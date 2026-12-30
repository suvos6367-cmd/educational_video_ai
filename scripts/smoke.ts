/**
 * Headless smoke test for the assistant brain + robot core (no DOM).
 *   node --experimental-strip-types scripts/smoke.ts   (or: npm run smoke)
 * Run through esbuild so the TS path aliases resolve the same way the app does.
 */
const store: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => {
    store[k] = v;
  },
  removeItem: (k: string) => {
    delete store[k];
  },
};
(globalThis as any).window = globalThis;

let pass = 0;
let fail = 0;
const ok = (cond: boolean, label: string, extra = '') => {
  if (cond) {
    pass++;
    console.log(`  \x1b[32m✓\x1b[0m ${label}`);
  } else {
    fail++;
    console.log(`  \x1b[31m✗\x1b[0m ${label} ${extra}`);
  }
};

async function main() {
  const { matchIntent, safeEvalCheck } = await import('./nluBridge.ts');
  const { RobotSim } = await import('../src/robot/sim.ts');
  const { RobotController } = await import('../src/robot/controller.ts');
  const { Assistant } = await import('../src/core/assistant.ts');
  const { searchKnowledge } = await import('../src/core/knowledge.ts');

  console.log('\n\x1b[36mINTENT PARSING\x1b[0m');
  // every declared pattern must at least compile — a bad regex is otherwise silent
  const { INTENT_EXAMPLES, allPatterns } = await import('./nluBridge.ts');
  ok(Array.isArray(allPatterns) && allPatterns.length > 20, 'intent table loaded', `n=${allPatterns?.length}`);
  const bad = allPatterns.filter((p) => {
    try {
      new RegExp(p);
      return false;
    } catch {
      return true;
    }
  });
  ok(bad.length === 0, 'all intent regexes compile', bad.join(' | '));
  ok(INTENT_EXAMPLES.length >= 12, 'example corpus present');
  const cases: Array<[string, string]> = [
    ['status report', 'robot.status'],
    ['Jarvis, what is the battery level', 'robot.status'],
    ['move the shoulder to forty five degrees', 'robot.joint.set'],
    ['set elbow to -30', 'robot.joint.set'],
    ['assume the wave pose', 'robot.pose'],
    ['drive forward one meter', 'robot.drive'],
    ['turn left 90 degrees', 'robot.drive'],
    ['navigate to the charging dock', 'robot.navigate'],
    ['pick up the red cube', 'robot.manipulate'],
    ['open the gripper', 'robot.gripper'],
    ['scan the room', 'robot.scan'],
    ['stop!', 'robot.emergency'],
    ['e-stop', 'robot.emergency'],
    ['resume', 'robot.resume'],
    ['switch to safe mode', 'robot.mode'],
    ['run the patrol routine', 'routine.patrol'],
    ['morning protocol', 'routine.morning'],
    ['remember that the crate labels face outward', 'memory.remember'],
    ['what do you remember', 'memory.recall'],
    ['explain inverse kinematics', 'knowledge.ask'],
    ["what's the time", 'assistant.time'],
    ['what is 12 * 8 + 5', 'math.calc'],
    ['help', 'assistant.help'],
    ['who are you', 'assistant.identity'],
  ];
  for (const [say, want] of cases) {
    const got = matchIntent(say);
    ok(got?.intent === want, `"${say}" → ${want}`, got ? `got ${got.intent} (${got.confidence.toFixed(2)})` : 'no match');
  }

  const slots = matchIntent('move the elbow to minus forty degrees');
  ok(slots?.slots.value === -40, 'slot: negative angle parsed', JSON.stringify(slots?.slots));
  const slots2 = matchIntent('drive forward 1.5 meters');
  ok(slots2?.slots.dist === 1.5, 'slot: distance parsed', JSON.stringify(slots2?.slots));

  console.log('\n\x1b[36mARITHMETIC\x1b[0m');
  ok(safeEvalCheck('12 * 8 + 5') === 101, '12*8+5 = 101');
  ok(safeEvalCheck('(2 + 3) * 4 ^ 2') === 80, 'operator precedence + power');
  ok(safeEvalCheck('100 / 8') === 12.5, 'division');
  ok(safeEvalCheck('7 % 3') === 1, 'modulo');
  ok(safeEvalCheck("what's 6 × 7") === 42, 'unicode times + filler words');
  ok(safeEvalCheck('alert(1)') === null, 'rejects non-arithmetic input');

  console.log('\n\x1b[36mKNOWLEDGE RETRIEVAL\x1b[0m');
  ok(searchKnowledge('how does a kalman filter fuse measurements')[0]?.id === 'kalman', 'kalman retrieved');
  ok(searchKnowledge('what is inverse kinematics')[0]?.id === 'ik', 'ik retrieved');
  ok(searchKnowledge('tell me about rosbridge topics')[0]?.id === 'ros', 'ros retrieved');

  console.log('\n\x1b[36mROBOT CORE + SAFETY\x1b[0m');
  const sim = new RobotSim();
  const ctrl = new RobotController(sim);
  // the browser runs this on rAF; here we drive the same clock by hand (5x)
  const clock = setInterval(() => sim.step(0.05), 10);
  const settle = async (ms: number) => new Promise((r) => setTimeout(r, ms));
  const before = sim.state.pose.x;
  const r1 = await ctrl.run({ kind: 'joint', key: 'shoulder', target: 45 });
  ok(r1.ok, 'joint command accepted', r1.detail);
  ok(Math.abs(sim.state.joints.find((j) => j.key === 'shoulder')!.target - 45) < 0.01, 'joint target applied');
  const r2 = await ctrl.run({ kind: 'joint', key: 'shoulder', target: 400 });
  ok(r2.ok && sim.state.joints.find((j) => j.key === 'shoulder')!.pos <= 95.01, 'joint limit clamps 400° → 95°');
  const r3 = await ctrl.run({ kind: 'goto', x: 12, y: 0 });
  ok(Math.hypot(sim.state.pose.x, sim.state.pose.y) <= 4.21, 'geofence honoured on nav', `x=${sim.state.pose.x}`);
  sim.eStop();
  const r4 = await ctrl.run({ kind: 'joint', key: 'elbow', target: 20 });
  ok(!r4.ok && sim.state.estopLatched, 'E-START blocks motion while latched', r4.detail);
  sim.resetEStop();
  const r5 = await ctrl.run({ kind: 'pose', name: 'wave' });
  ok(r5.ok, 'pose executes after latch reset', r5.detail);
  ok(before === 0, 'baseline sanity');

  await settle(200);
  console.log('\n\x1b[36mASSISTANT TURN (voice → intent → actuation → reply)\x1b[0m');
  const spoken: string[] = [];
  const say = Object.assign((t: string) => spoken.push(t), { stop: () => {} });
  const a = new Assistant(ctrl, say as any);
  sim.state.battery = 91;
  await a.submit('status report');
  const last = (await import('../src/state/store.ts')).useStore.getState().messages.filter((m) => m.role === 'jarvis').pop();
  ok(!!last && /battery/i.test(last.text) && /percent/i.test(last.text), 'status reply carries telemetry', last?.text.slice(0, 90));
  ok(spoken.length > 0, 'reply voiced');

  await a.submit('move the wrist to thirty degrees');
  const w = sim.state.joints.find((j) => j.key === 'wrist_pitch')!;
  ok(Math.abs(w.target - 30) < 0.01, 'voice command reached the actuator', `target=${w.target}`);

  await a.submit('stop');
  ok(sim.state.twist.v === 0, 'stop zeroes the base');

  await a.submit('e-stop');
  ok(sim.state.estopLatched, 'e-stop latched by voice');
  await a.submit('reset');
  ok(!sim.state.estopLatched && sim.state.mode === 'safe', 'reset → safe mode');

  await a.submit('remember that the human operator is Priya');
  const { memory } = await import('../src/core/memory.ts');
  ok(memory.facts().some((f) => f.text.includes('Priya')), 'memory persisted to localStorage');

  await a.submit('run the patrol routine');
  await new Promise((res) => setTimeout(res, 400));
  const st = (await import('../src/state/store.ts')).useStore.getState();
  ok(st.plan?.steps.length === 5 && st.plan.status === 'running', 'planner compiled a 5-step mission', JSON.stringify(st.plan?.status));
  st.abortPlan('test');
  ok(st.plan?.status === 'aborted' || (await import('../src/state/store.ts')).useStore.getState().plan?.status === 'aborted', 'mission abortable');

  clearInterval(clock);
  console.log(`\n\x1b[1m${fail === 0 ? '\x1b[32mALL PASS' : '\x1b[31mFAILURES'}\x1b[0m  ${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error('smoke crashed:', e);
  process.exit(1);
});
