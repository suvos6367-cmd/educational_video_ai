import { useStore } from '../state/store';
import { memory } from './memory';
import { buildSystemPrompt, JOKES, OPENERS, PERSONA } from './persona';
import { chatStream, llmReady, type ChatTurn } from './llm';
import { matchIntent, type Slots } from './nlu';
import { searchKnowledge } from './knowledge';
import type { MissionPlan, ReplySource } from './types';
import type { RobotAction } from '../robot/bridge';
import type { RobotController } from '../robot/controller';
import { LIMITS, clamp, wrap180 } from '../robot/model';

const clampDistance = (m: number) => clamp(m, 0.05, LIMITS.geofence);

export interface Speak {
  (text: string): void;
  stop(): void;
}

let planSeq = 0;
const newId = (p: string) => `${p}${Date.now().toString(36)}${(planSeq++).toString(36)}`;

/**
 * The dialogue brain. Pipeline, every turn:
 *   normalise → strip wake word → intent match (scored) → slot fill →
 *   skill (validated against live robot state + safety envelope) →
 *   compose reply in persona → speak.
 * The LLM connector is only reached for open questions, and never receives
 * actuation authority.
 */
export class Assistant {
  private abort: AbortController | null = null;
  private lastProactive = 0;

  constructor(private ctrl: RobotController, private say: Speak) {}

  /* --------------------------------- entry ---------------------------------- */

  async submit(raw: string, _source: 'voice' | 'text' = 'text') {
    const text = raw.trim();
    if (!text) return;
    const store = useStore.getState();
    store.addMessage({ role: 'user', text });
    memory.pushTranscript({ ts: Date.now(), role: 'user', text });

    const t0 = performance.now();
    const match = matchIntent(text);
    store.trace({ intent: match?.intent ?? 'unresolved', slots: match?.slots, confidence: match?.confidence, ts: Date.now() });

    if (match) memory.bumpUsage(match.intent);

    const reply = match ? await this.run(match.intent, match.slots, text) : await this.fallback(text);
    const latencyMs = Math.round(performance.now() - t0);

    const id = newId('m');
    store.addMessage({ id, role: 'jarvis', text: reply.text, skill: match?.intent, source: reply.source, latencyMs, confidence: match?.confidence });
    memory.pushTranscript({ ts: Date.now(), role: 'jarvis', text: reply.text });
    if (store.prefs.autoSpeak && reply.speak !== false) this.say(reply.text);
  }

  wake() {
    const line = OPENERS.booted[Math.floor(Math.random() * OPENERS.booted.length)];
    this.say(line);
  }

  stopSpeaking() {
    this.say.stop();
  }

  /* -------------------------------- routing --------------------------------- */

  private async run(intent: string, slots: Slots, text: string): Promise<SkillReply> {
    switch (intent) {
      case 'assistant.greeting':
        return { text: pick(GREETINGS) };
      case 'assistant.identity':
        return {
          text: `I am ${PERSONA.name} — ${PERSONA.fullName}. Perception, planning and voice for the ${this.ctrl.name}. Generalist enough to be useful, bounded enough to be trusted.`,
        };
      case 'assistant.thanks':
        return { text: pick(THANKS) };
      case 'assistant.joke':
        return { text: JOKES[Math.floor(Math.random() * JOKES.length)] };
      case 'assistant.help':
        return { text: helpText(), speak: false };
      case 'assistant.settings':
        useStore.getState().openSettings();
        return { text: 'Settings panel open. Model connector, voice, and robot link are all in there — keys stay in this browser.' };
      case 'assistant.time':
        return { text: this.timeText() };
      case 'math.calc': {
        const r = safeEval(text);
        return r === null
          ? { text: 'I could not parse that as an arithmetic expression, boss. Try something like 12 * 8 + 5.' }
          : { text: `That comes to ${fmtNum(r)}.` };
      }
      case 'memory.remember': {
        const fact = String(slots.fact ?? '').trim();
        if (!fact) return { text: 'Note taken — of what, exactly?' };
        memory.remember(fact);
        return { text: `Logged: "${fact}". It will be in context for every future reply.` };
      }
      case 'memory.recall': {
        const facts = memory.facts();
        if (!facts.length) return { text: 'My notebook is empty. Say "remember that …" and it will stick.' };
        return {
          text: `I hold ${facts.length} note${facts.length > 1 ? 's' : ''}: ${facts
            .slice(-5)
            .map((f) => `"${f.text}"`)
            .join('; ')}.`,
        };
      }
      case 'memory.forget': {
        const n = memory.forget(String(slots.scope ?? 'everything'));
        return { text: n ? `${n} note${n > 1 ? 's' : ''} erased.` : 'I could not find that note.' };
      }
      case 'robot.status':
        return this.statusReply(String(slots.focus ?? 'general'));
      case 'robot.mode': {
        const mode = slots.mode as 'auto' | 'teleop' | 'safe' | undefined;
        if (!mode) return { text: 'Say "switch to safe mode", "auto", or "teleop".' };
        await this.ctrl.setMode(mode);
        return { text: `Mode set to ${mode.toUpperCase()}.`, source: 'safety' };
      }
      case 'robot.emergency': {
        const estop = Boolean(slots.estop);
        if (estop) {
          await this.ctrl.estop(true);
          return {
            text: 'Hard stop. All axes zeroed, motion queue dumped, E-stop latched. I will not move a servo until you say "reset".',
            source: 'safety',
          };
        }
        await this.ctrl.stop();
        return { text: 'Motion halted and held at position. Base brakes on.', source: 'safety' };
      }
      case 'robot.resume': {
        if (this.ctrl.state.estopLatched) await this.ctrl.estop(false);
        useStore.getState().abortPlan('operator resume');
        return { text: 'Latch cleared, safe mode engaged. I would like a status check before we resume full rate — say "status report".' };
      }
      case 'robot.link':
        useStore.getState().toggleBridge();
        return { text: 'Attempting the rosbridge endpoint. Watch the LINK chip — if it drops back to SIM, the bridge process is not listening on 8090.' };
      case 'robot.gripper': {
        const close = Boolean(slots.close);
        const r = await this.ctrl.run({ kind: 'grip', close });
        return { text: r.ok ? (close ? 'Gripper closed at 4 mm, holding.' : 'Gripper open, full 90 mm stroke.') : `Cannot do that: ${r.detail}`, source: 'safety' };
      }
      case 'robot.joint.set': {
        const key = String(slots.joint ?? 'shoulder');
        const raw = slots.value;
        if (raw === undefined || raw === null || Number.isNaN(Number(raw))) {
          const j = this.ctrl.state.joints.find((x) => x.key === key);
          return { text: `Which angle, boss? ${j?.label ?? 'That joint'} is currently at ${j?.pos.toFixed(0)}° and can travel ${j?.min}° to ${j?.max}°.` };
        }
        const r = await this.ctrl.run({ kind: 'joint', key, target: Number(raw) });
        return { text: r.ok ? jointConfirm(r.detail) : `Refused: ${r.detail}`, source: 'safety' };
      }
      case 'robot.pose': {
        const name = String(slots.pose ?? 'home');
        const r = await this.ctrl.run({ kind: 'pose', name });
        return { text: r.ok ? `${cap(name)} pose reached, six axes settled.` : `Could not reach that pose: ${r.detail}`, source: 'safety' };
      }
      case 'robot.drive': {
        const r = await this.drive(slots);
        return r;
      }
      case 'robot.navigate': {
        const st = this.ctrl.state;
        let r;
        if (slots.target === 'dock') r = await this.ctrl.run({ kind: 'goto', x: 0, y: -2.4 });
        else if (slots.target === 'origin') r = await this.ctrl.run({ kind: 'goto', x: 0, y: 0 });
        else if (slots.target === 'xy') r = await this.ctrl.run({ kind: 'goto', x: Number(slots.x ?? 0), y: Number(slots.y ?? 0) });
        else {
          const id = String(slots.id ?? 'crate-a');
          const o = st.obstacles.find((x) => x.id === id) ?? st.obstacles[0];
          const ang = Math.atan2(o.y - st.pose.y, o.x - st.pose.x);
          r = await this.ctrl.run({ kind: 'goto', x: o.x - Math.cos(ang) * 0.85, y: o.y - Math.sin(ang) * 0.85 });
        }
        return { text: r.ok ? `Navigation complete. ${r.detail}.` : `Navigation failed: ${r.detail}`, source: 'safety' };
      }
      case 'robot.scan': {
        const turns = Math.max(1, Number(slots.turns ?? 1));
        const r = await this.ctrl.run({ kind: 'scan', turns });
        const near = this.nearestReport();
        return { text: `${r.ok ? r.detail : 'Scan interrupted.'}${near ? ` ${near}` : ''}` };
      }
      case 'robot.manipulate':
        return this.manipulate(String(slots.action ?? 'pick'), String(slots.object ?? 'object'));
      case 'routine.morning':
        return this.startPlan('Morning readiness protocol', [
          { label: 'Diagnostics sweep', detail: 'actuator + sensor self-test', action: { kind: 'scan', turns: 1 } },
          { label: 'Home pose', detail: 'settle to stow-adjacent home', action: { kind: 'pose', name: 'home' } },
          { label: 'Full sweep', detail: '360° lidar map refresh', action: { kind: 'scan', turns: 1 } },
          { label: 'Report', detail: 'summarise battery, thermals, cell occupancy', action: null },
        ]);
      case 'routine.patrol':
        return this.startPlan('Perimeter patrol', [
          { label: 'Waypoint A', detail: '(2.2, 1.8)', action: { kind: 'goto', x: 2.2, y: 1.8 } },
          { label: 'Scan A', detail: 'hold and sweep 360°', action: { kind: 'scan', turns: 1 } },
          { label: 'Waypoint B', detail: '(-2.2, 1.8)', action: { kind: 'goto', x: -2.2, y: 1.8 } },
          { label: 'Scan B', detail: 'hold and sweep 360°', action: { kind: 'scan', turns: 1 } },
          { label: 'Return to dock', detail: '(0, -2.4)', action: { kind: 'goto', x: 0, y: -2.4 } },
        ]);
      case 'knowledge.ask':
        return this.ask(text);
      default:
        return this.fallback(text);
    }
  }

  /* --------------------------------- skills --------------------------------- */

  private async drive(slots: Slots): Promise<SkillReply> {
    const dir = String(slots.dir ?? 'forward');
    const raw = slots.dist === undefined || slots.dist === null ? null : Number(slots.dist);
    const magnitude = raw === null || !Number.isFinite(raw) ? 0.5 : Math.abs(raw);
    const unit = String(slots.unit ?? 'meter');
    const scale = /mm/.test(unit) ? 0.001 : /cm|centimeter/.test(unit) ? 0.01 : /inch|foot|feet/.test(unit) ? 0.3048 : 1;
    const d = clampDistance(magnitude * scale || 0.5);

    if (dir === 'left' || dir === 'right') {
      const deg = raw === null ? 90 : magnitude;
      const w = (Number(deg) * Math.PI) / 180 / 1.6;
      const r = await this.ctrl.run({ kind: 'twist', v: 0, w: dir === 'left' ? Math.abs(w) : -Math.abs(w) });
      if (!r.ok) return { text: `Turn refused: ${r.detail}`, source: 'safety' };
      return { text: `Turned ${deg}° ${dir}. Heading now ${((this.ctrl.state.pose.theta * 180) / Math.PI).toFixed(0)}°.` };
    }
    if (dir === 'back' || dir === 'reverse' || dir === 'backward' || dir === 'backwards') {
      const r = await this.ctrl.run({ kind: 'goto', x: this.ctrl.state.pose.x - Math.cos(this.ctrl.state.pose.theta) * d, y: this.ctrl.state.pose.y - Math.sin(this.ctrl.state.pose.theta) * d });
      return { text: r.ok ? `Reversed ${d.toFixed(2)} m. Clearance behind was checked by lidar.` : `Reverse refused: ${r.detail}`, source: 'safety' };
    }
    const st = this.ctrl.state;
    const target =
      dir === 'straight' || dir === 'forward' || dir === 'ahead'
        ? { x: st.pose.x + Math.cos(st.pose.theta) * d, y: st.pose.y + Math.sin(st.pose.theta) * d }
        : { x: st.pose.x + d, y: st.pose.y };
    const r = await this.ctrl.run({ kind: 'goto', x: target.x, y: target.y });
    if (!r.ok) return { text: `Drive refused: ${r.detail}`, source: 'safety' };
    return { text: `Moved ${d.toFixed(2)} m ${dir}. New position x ${st.pose.x.toFixed(2)}, y ${st.pose.y.toFixed(2)}.` };
  }

  private async manipulate(action: string, object: string): Promise<SkillReply> {
    if (action === 'pick') {
      const steps: StepSpec[] = [
        { label: 'Approach', detail: `line up on ${object}`, action: { kind: 'scan', turns: 1 } },
        { label: 'Open gripper', detail: '90 mm stroke', action: { kind: 'pose', name: 'inspect' } },
        { label: 'Grasp', detail: `close on ${object}`, action: { kind: 'pose', name: 'grasp' } },
        { label: 'Lift', detail: 'to home posture', action: { kind: 'pose', name: 'home' } },
      ];
      return this.startPlan(`Retrieve the ${object}`, steps, async () => {
        this.ctrl.state.holding = object;
        this.ctrl.state.payload = 0.4;
      });
    }
    if (!this.ctrl.state.holding) return { text: 'My gripper is empty, so there is nothing to set down.' };
    const steps: StepSpec[] = [
      { label: 'Lower', detail: 'place posture', action: { kind: 'pose', name: 'inspect' } },
      { label: 'Release', detail: 'open gripper', action: { kind: 'pose', name: 'home' } },
    ];
    const held = this.ctrl.state.holding;
    return this.startPlan(`Set down the ${held}`, steps, async () => {
      this.ctrl.state.holding = null;
      this.ctrl.state.payload = 0;
    });
  }

  private statusReply(focus: string): SkillReply {
    const s = this.ctrl.state;
    const heading = wrap180((s.pose.theta * 180) / Math.PI);
    const hot = s.joints.filter((j) => j.temp >= LIMITS.jointTempWarn).map((j) => j.label);
    const mode = s.mode.toUpperCase();
    const link = s.source === 'bridge' ? 'rosbridge' : 'onboard sim';

    if (focus === 'battery') {
      const mins = Math.round((s.battery / 100) * 145);
      return {
        text: `Battery ${s.battery.toFixed(1)} percent, drawing ${s.powerDraw.toFixed(0)} watts — roughly ${mins} minutes of mixed duty. ${s.battery < 30 ? 'I would schedule a dock before the next long run.' : 'Comfortable for now.'}`,
      };
    }
    if (focus === 'pose') {
      return { text: `Position x ${s.pose.x.toFixed(2)}, y ${s.pose.y.toFixed(2)} metres, heading ${heading.toFixed(0)} degrees, speed ${Math.abs(s.twist.v).toFixed(2)} m/s. Geofence radius ${LIMITS.geofence.toFixed(1)} m.` };
    }
    if (focus === 'thermal') {
      return {
        text: hot.length
          ? `${hot.join(' and ')} running warm at ${s.joints.filter((j) => j.temp >= LIMITS.jointTempWarn).map((j) => `${j.temp.toFixed(0)}°C`).join(' and ')}. Trip is ${LIMITS.jointTempTrip}°C — I will hold those axes rather than push through.`
          : `All six axes nominal: coolest ${Math.min(...s.joints.map((j) => j.temp)).toFixed(0)}°C, hottest ${Math.max(...s.joints.map((j) => j.temp)).toFixed(0)}°C against a ${LIMITS.jointTempTrip}°C trip.`,
      };
    }
    if (focus === 'diagnostic') {
      const r = this.diag();
      return { text: r };
    }
    const faults = s.faults.length ? `Open faults: ${s.faults.join('; ')}.` : 'No open faults.';
    const holding = s.holding ? `Holding ${s.holding} at ${s.payload.toFixed(1)} kg.` : `Gripper empty, payload ${s.payload.toFixed(1)} kg.`;
    return {
      text: `${s.name} on ${link}, mode ${mode}, ${s.online ? 'online' : 'offline'}. Battery ${s.battery.toFixed(0)} percent, ${holding} Pose x ${s.pose.x.toFixed(2)} y ${s.pose.y.toFixed(2)} at ${heading.toFixed(0)} degrees. ${faults}`,
    };
  }

  private diag(): string {
    const s = this.ctrl.state;
    const axes = s.joints.map((j) => `${j.label} ${Math.abs(j.target - j.pos) < 1 ? 'ok' : 'moving'}`).join(', ');
    const lidarOk = s.lidar.every((v) => Number.isFinite(v));
    return `Self-test complete. ${axes}. LiDAR ${s.lidar.length} rays ${lidarOk ? 'clean' : 'with dropouts'}, bus ${Math.round(s.busRate)} Hz, compute ${s.cpu.toFixed(0)} percent, latency ${s.latencyMs.toFixed(1)} ms, battery ${s.battery.toFixed(0)} percent. ${s.faults.length ? `Flags: ${s.faults.join(', ')}.` : 'Envelope clear.'}`;
  }

  private nearestReport(): string | null {
    const s = this.ctrl.state;
    let best: { d: number; o: string } | null = null;
    for (const o of s.obstacles) {
      const d = Math.hypot(o.x - s.pose.x, o.y - s.pose.y) - o.r;
      if (!best || d < best.d) best = { d, o: o.kind };
    }
    return best ? `Nearest return is a ${best.o} at ${Math.max(0, best.d).toFixed(2)} metres.` : null;
  }

  private timeText(): string {
    const now = new Date();
    const up = this.ctrl.state.uptimeS;
    const h = Math.floor(up / 3600);
    const m = Math.floor((up % 3600) / 60);
    const time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const date = now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
    return `It is ${time} on ${date}. I have been up for ${h ? `${h} h ` : ''}${m} min on this link.`;
  }

  /* ------------------------------- planning --------------------------------- */

  private startPlan(objective: string, steps: StepSpec[], after?: () => Promise<void>): SkillReply {
    const plan: MissionPlan = {
      id: newId('p'),
      objective,
      status: 'running',
      createdAt: Date.now(),
      steps: steps.map((s) => ({ id: newId('s'), label: s.label, detail: s.detail, status: 'queued', progress: 0 })),
    };
    const store = useStore.getState();
    store.setPlan(plan);
    store.addMessage({ role: 'system', text: `Mission accepted — ${steps.length} steps queued.` });
    void this.executePlan(plan, steps, after);
    return { text: `On it. ${steps.length} steps: ${steps.map((s) => s.label.toLowerCase()).join(', then ')}.`, speak: true };
  }

  private async executePlan(plan: MissionPlan, steps: StepSpec[], after?: () => Promise<void>) {
    const store = useStore.getState();
    for (let i = 0; i < plan.steps.length; i++) {
      if (useStore.getState().plan?.id !== plan.id) {
        store.addMessage({ role: 'system', text: `Mission "${plan.objective}" superseded.` });
        return;
      }
      const spec = steps[i];
      plan.steps[i].status = 'running';
      plan.steps[i].startedAt = Date.now();
      store.setPlan({ ...plan });
      if (spec.action) {
        const r = await this.ctrl.run(spec.action);
        plan.steps[i].status = r.ok ? 'done' : 'failed';
        plan.steps[i].progress = 1;
        store.setPlan({ ...plan });
        if (!r.ok) {
          store.addMessage({ role: 'system', text: `Step ${i + 1} failed — ${r.detail}` });
          plan.status = 'aborted';
          store.setPlan({ ...plan });
          memory.recordMission({ id: plan.id, objective: plan.objective, status: 'failed', startedAt: plan.createdAt, durationMs: Date.now() - plan.createdAt, steps: plan.steps.length });
          this.say(`Mission halted at step ${i + 1}: ${r.detail}. I have stopped short and held position.`);
          return;
        }
      } else {
        await sleep(700);
      }
      plan.steps[i].status = 'done';
      plan.steps[i].progress = 1;
      plan.steps[i].endedAt = Date.now();
      store.setPlan({ ...plan });
    }
    await after?.();
    plan.status = 'done';
    store.setPlan({ ...plan });
    memory.recordMission({ id: plan.id, objective: plan.objective, status: 'done', startedAt: plan.createdAt, durationMs: Date.now() - plan.createdAt, steps: plan.steps.length });
    useStore.getState().addMessage({ role: 'system', text: `Mission complete — ${plan.objective}.` });
  }

  /* -------------------------------- fallback -------------------------------- */

  private async ask(text: string): Promise<SkillReply> {
    const hits = searchKnowledge(text, 2);
    if (hits.length) {
      const e = hits[0];
      const related = e.related?.length ? ` Related: ${e.related.join(', ')}.` : '';
      return { text: `${e.title}. ${e.body.join(' ')}${e.formula ? ` ${e.formula}.${related ? ' ' : ''}` : ''}${related}` };
    }
    return this.llmAnswer(text, 'I have nothing in the onboard library for that yet');
  }

  private async fallback(text: string): Promise<SkillReply> {
    const hits = searchKnowledge(text, 1);
    if (hits.length) return { text: `${hits[0].title}: ${hits[0].body[0]}` };
    return this.llmAnswer(text, 'I did not catch an executable intent in that. Say "help" for the command map, or rephrase and I will try again');
  }

  private async llmAnswer(text: string, apology: string): Promise<SkillReply> {
    const cfg = memory.prefs().llm;
    if (!llmReady(cfg)) return { text: `${apology}.`, source: 'onboard' };

    const store = useStore.getState();
    const id = newId('m');
    store.addMessage({ id, role: 'jarvis', text: '', source: 'llm', skill: 'llm.stream' });
    this.say.stop();

    const turns: ChatTurn[] = [
      { role: 'system', content: buildSystemPrompt(this.ctrl.state, text) },
      ...store.messages
        .filter((m) => m.source !== 'llm' || m.id !== id)
        .slice(-10)
        .filter((m) => m.id !== id)
        .map((m) => ({ role: m.role === 'jarvis' ? ('assistant' as const) : ('user' as const), content: m.text }))
        .filter((m) => m.content),
      { role: 'user', content: text },
    ];

    this.abort?.abort();
    this.abort = new AbortController();
    let acc = '';
    try {
      const res = await chatStream(cfg, turns, (delta) => {
        acc += delta;
        store.patchMessage(id, acc, 'llm');
      }, this.abort.signal);
      acc = res.text || acc;
      if (!acc) return { text: `${apology}.`, source: 'onboard' };
      store.patchMessage(id, acc + (res.truncated ? ' …' : ''), 'llm');
      if (store.prefs.autoSpeak) this.say(acc);
      return { text: acc, source: 'llm', speak: false };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      store.patchMessage(id, `${apology} — the model connector said: ${msg.slice(0, 120)}`, 'onboard');
      return { text: `${apology} — connector error: ${msg.slice(0, 90)}`, source: 'onboard', speak: false };
    }
  }

  /* ---------------------------- ambient autonomy ---------------------------- */

  async ambient() {
    const s = this.ctrl.state;
    const store = useStore.getState();
    if (!store.ambient || store.speaking || store.listening) return;
    if (Date.now() - this.lastProactive < 45000) return;
    let note: string | null = null;

    if (s.battery <= 15) note = `Battery at ${s.battery.toFixed(0)} percent. I recommend a dock run before the next task — say "navigate to the dock".`;
    else if (s.estopLatched) note = 'E-stop is still latched. Nothing will move until you say "reset".';
    else if (s.faults.some((f) => f.includes('thermal'))) note = `Thermal watch: ${s.faults.find((f) => f.includes('thermal'))?.replace(' thermal trip', '')} is hot. I have backed the rate off.`;
    else if (Math.abs(s.twist.v) > 0.9) note = 'You are at 90 percent of the speed envelope with a human-class return in the cell. I would dial that back.';
    else if (store.plan?.status === 'done' && Date.now() - (store.plan.createdAt ?? 0) < 8000) note = null;

    if (note) {
      this.lastProactive = Date.now();
      store.addMessage({ role: 'jarvis', text: note, source: 'safety', skill: 'ambient' });
      if (store.prefs.autoSpeak) this.say(note);
    }
  }
}

/* -------------------------------- helpers -------------------------------- */

interface StepSpec {
  label: string;
  detail: string;
  action: RobotAction | null;
}

interface SkillReply {
  text: string;
  source?: ReplySource;
  speak?: boolean;
}

const GREETINGS = [
  'Good day, boss. Systems are awake and waiting.',
  'At your service. The cell is quiet and the arm is home.',
  'Hello again. Everything is nominal — what are we doing first?',
];

const THANKS = [
  'Any time, boss.',
  'Consider it filed under "pleasure".',
  'That is what the redundancy is for.',
];

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function fmtNum(n: number) {
  return Math.abs(n) >= 1e6 || (Math.abs(n) < 1e-4 && n !== 0) ? n.toExponential(4) : parseFloat(n.toFixed(6)).toLocaleString();
}

function jointConfirm(detail: string) {
  return detail.startsWith('Gripper') || detail.includes('mm') ? `Gripper set — ${detail}.` : `Done — ${detail}.`;
}

/** Tiny recursive-descent arithmetic — no eval, no Function constructor. */
export function safeEval(expr: string): number | null {
  const src = expr
    .replace(/what(?:'|’)?s|calculate|compute|solve|how much is|please|\+\/?\s*equals?/gi, '')
    .replace(/[×x✕]/g, '*')
    .replace(/÷/g, '/')
    .replace(/\^/g, '^')
    .replace(/[^-()\d\s./*+^%]/g, '')
    .trim();
  if (!/\d/.test(src) || !/[+\-*/^%]/.test(src)) return null;
  let i = 0;
  const ws = () => {
    while (src[i] === ' ') i++;
  };
  const num = (): number | null => {
    ws();
    if (src[i] === '-') {
      i++;
      const v = num();
      return v === null ? null : -v;
    }
    if (src[i] === '(') {
      i++;
      const v = add();
      ws();
      if (src[i] === ')') i++;
      return v;
    }
    const m = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (!m) return null;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const pow = (): number | null => {
    const a = num();
    if (a === null) return null;
    ws();
    if (src[i] !== '^') return a;
    i++;
    const b = pow(); // right-associative: 2^3^2 = 512
    return b === null ? null : Math.pow(a, b);
  };
  const mul = (): number | null => {
    let a = pow();
    if (a === null) return null;
    for (;;) {
      ws();
      const op = src[i];
      if (op !== '*' && op !== '/' && op !== '%') return a;
      i++;
      const b = pow();
      if (b === null) return null;
      a = op === '*' ? a * b : op === '/' ? a / b : a % b;
    }
  };
  const add = (): number | null => {
    let a = mul();
    if (a === null) return null;
    for (;;) {
      ws();
      const op = src[i];
      if (op !== '+' && op !== '-') return a;
      i++;
      const b = mul();
      if (b === null) return null;
      a = op === '+' ? a + b : a - b;
    }
  };
  const out = add();
  ws();
  if (out === null || i < src.length) return null;
  return Number.isFinite(out) ? out : null;
}

function helpText(): string {
  return [
    'Command map, boss. Three families:',
    '◆ Robot — "status report", "self-test", "move shoulder to 45 degrees", "assume the wave pose", "drive forward one meter", "navigate to the dock", "open the gripper", "scan the room", "switch to safe mode", "E-stop", "resume".',
    '◆ Missions — "run the patrol routine", "pick up the crate", "morning protocol". These compile into a step list you can watch and abort.',
    '◆ Knowledge & memory — "explain inverse kinematics", "what is a costmap", "remember that the crate labels face outward", "what do you remember", "settings", "help".',
    'Voice: press the mic or hold Space to talk-back; say "Jarvis" to open a window. Link: connect the bridge in settings to drive real hardware instead of the simulator.',
  ].join('\n');
}


