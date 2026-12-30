import type { RobotMode, RobotState } from '../core/types';
import {
  DOCK,
  LIMITS,
  POSES,
  castLidar,
  clamp,
  clampSpeed,
  createRobot,
  guardJointTarget,
  guardTwist,
  insideGeofence,
  nearestObstacleAhead,
  wrap180,
} from './model';

export type Outcome = { ok: boolean; detail: string };

export interface Motion {
  id: number;
  label: string;
  done: Promise<Outcome>;
  cancel: () => void;
}

type Progress = (dt: number, state: RobotState, t: number) => Outcome | null;

type Queued = {
  id: number;
  label: string;
  kind: string;
  progress: Progress;
  duration: number;
  onAbort?: () => void;
  resolve: (o: Outcome) => void;
};

type Active = {
  id: number;
  label: string;
  kind: string;
  t: number;
  duration: number;
  progress: Progress;
  onAbort?: () => void;
  resolve: (o: Outcome) => void;
};

export type SimEvent =
  | { type: 'log'; level: 'info' | 'warn' | 'error'; text: string }
  | { type: 'fault'; text: string };

/**
 * Physics-lite robot core. Everything the assistant does to the hardware goes
 * through this action vocabulary (or through the bridge, which mirrors it), so
 * swapping the simulator for real hardware never touches the dialogue layer.
 */
export class RobotSim {
  state: RobotState = createRobot();
  private active: Active | null = null;
  private queued: Queued[] = [];
  private motionId = 1;
  private frame = 0;
  private listeners = new Set<(e: SimEvent) => void>();

  on(cb: (e: SimEvent) => void) {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private emit(e: SimEvent) {
    this.listeners.forEach((l) => l(e));
  }

  log(level: SimLogLevel, text: string) {
    this.emit({ type: 'log', level, text });
  }

  get busy() {
    return this.active !== null;
  }

  get pending() {
    return this.queued.length;
  }

  /* ----------------------------- motion plumbing ---------------------------- */

  private start(label: string, kind: string, progress: Progress, opts?: { duration?: number; onAbort?: () => void }): Motion {
    let resolve!: (o: Outcome) => void;
    const done = new Promise<Outcome>((r) => (resolve = r));
    const id = this.motionId++;
    const motion: Motion = {
      id,
      label,
      done,
      cancel: () => this.cancel(id, 'cancelled by operator'),
    };
    const entry = { id, label, kind, progress, duration: opts?.duration ?? 0, onAbort: opts?.onAbort, resolve };
    done.then(() => {
      if (this.active?.id === id) this.active = null;
      this.flush();
    });
    if (this.active) this.queued.push(entry);
    else this.run(entry);
    return motion;
  }

  private run(entry: Queued) {
    this.active = {
      id: entry.id,
      label: entry.label,
      kind: entry.kind,
      t: 0,
      duration: entry.duration,
      progress: entry.progress,
      onAbort: entry.onAbort,
      resolve: entry.resolve,
    };
  }

  private cancel(id: number, reason: string) {
    if (this.active?.id === id) {
      const a = this.active;
      a.onAbort?.();
      a.resolve({ ok: false, detail: reason });
      this.active = null;
      this.flush();
      return;
    }
    const idx = this.queued.findIndex((q) => q.id === id);
    if (idx >= 0) {
      const [q] = this.queued.splice(idx, 1);
      q.onAbort?.();
      q.resolve({ ok: false, detail: reason });
    }
  }

  private flush() {
    this.state.activeMotion = this.active?.label ?? null;
    if (this.active) return;
    const next = this.queued.shift();
    if (next) this.run(next);
  }

  abortAll(reason = 'mission aborted') {
    const a = this.active;
    const q = this.queued;
    this.queued = [];
    this.state.twist = { v: 0, w: 0 };
    this.state.joints.forEach((j) => {
      j.vel = 0;
      j.target = j.pos;
    });
    q.forEach((entry) => {
      entry.onAbort?.();
      entry.resolve({ ok: false, detail: reason });
    });
    if (a) {
      a.onAbort?.();
      a.resolve({ ok: false, detail: reason });
      this.active = null;
      this.log('warn', `${a.label} — ${reason}`);
    }
  }

  /* -------------------------------- commands -------------------------------- */

  setMode(mode: RobotMode) {
    if (mode === 'estop') {
      this.eStop();
      return;
    }
    this.state.mode = mode;
    this.state.estopLatched = false;
    this.log('info', `drive mode → ${mode.toUpperCase()}`);
  }

  eStop() {
    this.state.estopLatched = true;
    this.state.mode = 'estop';
    this.state.twist = { v: 0, w: 0 };
    this.abortAll('E-STOP');
    this.state.joints.forEach((j) => {
      j.vel = 0;
      j.target = j.pos;
    });
    this.emit({ type: 'fault', text: 'E-STOP engaged — all axes zeroed, motion queue cleared' });
  }

  resetEStop() {
    if (!this.state.estopLatched) return;
    this.state.estopLatched = false;
    this.state.mode = 'safe';
    this.log('info', 'E-STOP reset — safe mode engaged, envelope re-checked');
  }

  drive(v: number, w: number, seconds = 1): Motion {
    const g = guardTwist(this.state, v, w);
    if (!g.ok) {
      this.log('error', `drive refused — ${g.reasons.join('; ')}`);
      return this.refused(g.reasons.join('; '));
    }
    if (g.reasons.length) this.log('warn', `drive adjusted — ${g.reasons.join('; ')}`);
    return this.start(
      `drive ${g.v.toFixed(2)} m/s · ${g.w.toFixed(2)} rad/s`,
      'drive',
      (_dt, s) => {
        s.twist = { v: g.v, w: g.w };
        return null;
      },
      {
        duration: seconds,
        onAbort: () => {
          this.state.twist = { v: 0, w: 0 };
        },
      },
    );
  }

  stopDrive() {
    this.state.twist = { v: 0, w: 0 };
  }

  moveJoint(key: string, target: number): Motion {
    const g = guardJointTarget(this.state, key, target);
    if (!g.ok) {
      this.log('error', `joint refused — ${g.reasons.join('; ')}`);
      return this.refused(g.reasons.join('; '));
    }
    if (g.reasons.length) this.log('warn', g.reasons.join('; '));
    const joint = this.state.joints.find((j) => j.key === key);
    if (!joint) return this.refused(`no such joint "${key}"`);
    joint.target = g.value;
    const label = `${joint.label} → ${g.value.toFixed(0)}${joint.unit === 'mm' ? ' mm' : '°'}`;
    return this.start(label, 'joint', (_dt, s) => {
      const j = s.joints.find((x) => x.key === key);
      if (!j) return { ok: false, detail: 'joint lost' };
      if (Math.abs(j.target - j.pos) < 0.5) {
        j.pos = j.target;
        j.vel = 0;
        return { ok: true, detail: `${j.label} holding at ${j.pos.toFixed(0)}${j.unit === 'mm' ? ' mm' : '°'}` };
      }
      return null;
    });
  }

  pose(name: string): Motion {
    const preset = POSES[name];
    if (!preset) return this.refused(`unknown pose "${name}"`);
    Object.entries(preset).forEach(([k, v]) => {
      const g = guardJointTarget(this.state, k, v);
      const j = this.state.joints.find((x) => x.key === k);
      if (j && g.ok) j.target = g.value;
    });
    return this.start(`pose:${name}`, 'pose', (_dt, s) => {
      const settled = s.joints.every((j) => Math.abs(j.target - j.pos) < 0.8);
      if (settled) {
        s.joints.forEach((j) => {
          j.pos = j.target;
        });
        return { ok: true, detail: `${name} pose reached` };
      }
      return null;
    });
  }

  goto(x: number, y: number): Motion {
    let target = { x, y };
    if (!insideGeofence(this.state, target.x, target.y)) {
      const d = Math.hypot(target.x, target.y) || 1;
      const k = LIMITS.geofence / d;
      target = { x: target.x * k, y: target.y * k };
      this.log('warn', `waypoint outside geofence — clamped to ${LIMITS.geofence.toFixed(1)} m datum`);
    }
    return this.start(
      `nav → (${target.x.toFixed(2)}, ${target.y.toFixed(2)})`,
      'goto',
      (dt, s) => {
        const dx = target.x - s.pose.x;
        const dy = target.y - s.pose.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.1) {
          s.twist = { v: 0, w: 0 };
          return { ok: true, detail: `arrived at (${target.x.toFixed(2)}, ${target.y.toFixed(2)})` };
        }
        const bearing = Math.atan2(dy, dx);
        const heading = wrap180((bearing * 180) / Math.PI - (s.pose.theta * 180) / Math.PI);
        const w = clampSpeed((heading * Math.PI) / 180 / 0.55, LIMITS.maxAngular);
        const g = guardTwist(s, clamp(dist * 0.9, 0, 0.7), w);
        if (!g.ok) {
          s.twist = { v: 0, w: 0 };
          return { ok: false, detail: g.reasons.join('; ') };
        }
        // Reactive avoidance: taper, then halt, on a close forward return.
        const ahead = nearestObstacleAhead(s, 45);
        let v = clamp(g.v, 0, dist * 1.7);
        if (ahead && ahead.dist < 0.8) v *= Math.max(0, (ahead.dist - 0.1) / 0.7);
        if (ahead && ahead.dist < 0.12 && Math.abs(heading) < 3) {
          s.twist = { v: 0, w: g.w };
          if (dt > 0) return { ok: false, detail: `path blocked by ${ahead.obstacle.kind} at ${ahead.dist.toFixed(2)} m` };
        }
        s.twist = { v, w: g.w };
        return null;
      },
      {
        duration: 45,
        onAbort: () => {
          this.state.twist = { v: 0, w: 0 };
        },
      },
    );
  }

  dock(): Motion {
    return this.goto(DOCK.x, DOCK.y);
  }

  grip(close: boolean): Motion {
    return this.moveJoint('gripper', close ? 4 : 90);
  }

  scan(turns = 1): Motion {
    const total = 360 * turns;
    const start = this.state.sweep;
    let acc = 0;
    return this.start(`lidar scan ×${turns}`, 'scan', (dt, s) => {
      acc += dt * 180;
      s.sweep = (start + acc) % 360;
      if (acc >= total) return { ok: true, detail: `scan complete — ${s.obstacles.length} mapped returns` };
      return null;
    });
  }

  wait(ms: number): Motion {
    return this.start(`hold ${(ms / 1000).toFixed(1)} s`, 'wait', (_dt, s) => {
      s.cpu = Math.max(8, s.cpu - 0.4);
      return null;
    }, { duration: ms / 1000 });
  }

  approach(idOrIndex: string): Motion {
    const n = Number(idOrIndex);
    const o =
      this.state.obstacles.find((x) => x.id === idOrIndex) ??
      (Number.isFinite(n) ? this.state.obstacles[clamp(Math.trunc(n), 0, this.state.obstacles.length - 1)] : undefined);
    if (!o) return this.refused(`no mapped object "${idOrIndex}"`);
    const ang = Math.atan2(o.y - this.state.pose.y, o.x - this.state.pose.x);
    return this.goto(o.x - Math.cos(ang) * 0.85, o.y - Math.sin(ang) * 0.85);
  }

  pick(itemId = 'crate-a'): Motion {
    const grip = this.state.joints.find((j) => j.key === 'gripper');
    if (grip) grip.target = 90;
    return this.start(`pick ${itemId}`, 'pick', (_dt, s) => {
      const open = s.joints.find((j) => j.key === 'gripper');
      const settled = s.joints.every((j) => Math.abs(j.target - j.pos) < 1);
      if (!settled || !open) return null;
      if (s.payload + 0.4 > LIMITS.maxPayload) return { ok: false, detail: 'payload limit would be exceeded' };
      s.payload = Math.min(LIMITS.maxPayload, s.payload + 0.4);
      s.holding = itemId;
      Object.entries(POSES.grasp).forEach(([k, v]) => {
        const j = s.joints.find((x) => x.key === k);
        if (j) j.target = k === 'gripper' ? 6 : v;
      });
      return { ok: true, detail: `grasped ${itemId} · ${s.payload.toFixed(1)} kg` };
    });
  }

  place(): Motion {
    if (!this.state.holding) return this.refused('gripper is empty — nothing to place');
    const held = this.state.holding;
    return this.start(`place ${held}`, 'place', (_dt, s) => {
      const settled = s.joints.every((j) => Math.abs(j.target - j.pos) < 1);
      if (!settled) return null;
      s.holding = null;
      s.payload = 0;
      Object.entries(POSES.home).forEach(([k, v]) => {
        const j = s.joints.find((x) => x.key === k);
        if (j) j.target = k === 'gripper' ? 90 : v;
      });
      return { ok: true, detail: `released ${held}` };
    });
  }

  selfTest(): Motion {
    let acc = 0;
    return this.start('diagnostics sweep', 'test', (dt, s) => {
      acc += dt;
      s.sweep = (s.sweep + dt * 300) % 360;
      if (acc >= 2.2) {
        return {
          ok: true,
          detail: `actuators ${s.joints.length}/${s.joints.length} · lidar ${s.lidar.length} rays · bus ${Math.round(s.busRate)} Hz`,
        };
      }
      return null;
    });
  }

  private refused(detail: string): Motion {
    return { id: this.motionId++, label: detail, done: Promise.resolve({ ok: false, detail }), cancel: () => {} };
  }

  /* ---------------------------------- tick ---------------------------------- */

  step(dtRaw: number) {
    const dt = clamp(dtRaw, 0.001, 0.05);
    const s = this.state;
    this.frame++;

    if (s.source === 'bridge') {
      s.uptimeS += dt;
      s.sweep = (s.sweep + dt * 120) % 360;
      this.tickMotion(dt);
      return;
    }

    s.uptimeS += dt;

    if (s.estopLatched || !s.online) {
      s.twist = { v: 0, w: 0 };
      s.joints.forEach((j) => {
        j.vel = 0;
        j.temp = Math.max(29, j.temp - dt * 2.2);
        j.target = j.pos;
      });
      s.cpu = Math.max(6, s.cpu - dt * 6);
      s.powerDraw = Math.max(20, s.powerDraw - dt * 12);
      s.battery = Math.max(0, s.battery - dt * 0.006);
      if (this.frame % 4 === 0) s.lidar = castLidar(s);
      this.tickMotion(dt);
      return;
    }

    // Servo integration + thermal model.
    let moving = 0;
    s.joints.forEach((j) => {
      const err = j.target - j.pos;
      if (Math.abs(err) < 0.05) {
        j.vel = 0;
        j.temp = Math.max(29, j.temp - dt * 1.6);
        return;
      }
      const rateCap = j.unit === 'mm' ? 150 : LIMITS.maxJointSpeed * (s.mode === 'safe' ? 0.4 : 1);
      const desired = clampSpeed(err * 3.4, rateCap);
      j.vel += (desired - j.vel) * Math.min(1, dt * 9);
      const delta = j.vel * dt;
      if (j.unit === 'deg') j.pos = wrap180(j.pos + delta);
      else j.pos = clamp(j.pos + delta, j.min, j.max);
      moving++;
      const load = Math.abs(j.vel) / rateCap;
      j.temp = Math.min(LIMITS.jointTempTrip + 10, j.temp + dt * (load * 4 - 1.1));
      const tag = `${j.label} thermal trip`;
      if (j.temp >= LIMITS.jointTempTrip && !s.faults.includes(tag)) {
        s.faults.push(tag);
        j.target = j.pos;
        this.emit({ type: 'fault', text: `${j.label} at ${j.temp.toFixed(0)}°C — axis held until cooling` });
      }
    });

    // Differential-drive base integration.
    const v = s.twist.v;
    const w = s.twist.w;
    if (Math.abs(v) > 1e-4 || Math.abs(w) > 1e-4) {
      const theta = s.pose.theta + w * dt;
      const nx = s.pose.x + Math.cos(theta) * v * dt;
      const ny = s.pose.y + Math.sin(theta) * v * dt;
      if (insideGeofence(s, nx, ny)) {
        s.pose = { x: nx, y: ny, theta };
        if (this.frame % 5 === 0) {
          s.odomTrail.push({ x: nx, y: ny });
          if (s.odomTrail.length > 240) s.odomTrail.shift();
        }
      } else {
        s.twist = { v: 0, w: 0 };
        this.log('warn', 'geofence boundary reached — commanded halt');
      }
    }

    // Compute / power model.
    const cpuTarget = Math.min(96, 10 + moving * 7 + (Math.abs(v) + Math.abs(w)) * 9);
    const memTarget = Math.min(92, 32 + moving * 2.4);
    const powTarget = 38 + moving * 26 + (Math.abs(v) + Math.abs(w)) * 34;
    s.cpu += (cpuTarget - s.cpu) * dt * 3;
    s.memory += (memTarget - s.memory) * dt * 1.6;
    s.powerDraw += (powTarget - s.powerDraw) * dt * 2.4;
    s.battery = Math.max(0, s.battery - dt * (s.powerDraw / 52000));
    s.frameRate = 30 - Math.abs(w) * 4 + (Math.random() - 0.5) * 0.8;
    s.busRate = 200 - s.cpu * 0.35 + (Math.random() - 0.5) * 4;
    s.latencyMs = Math.max(2, 7 + s.cpu * 0.11 + (Math.random() - 0.5) * 2);
    s.linkQuality = clamp(1 - s.latencyMs / 90, 0.2, 1);

    if (this.frame % 2 === 0) s.lidar = castLidar(s);
    s.sweep = (s.sweep + dt * 150) % 360;

    // Fault bookkeeping.
    s.faults = s.faults.filter((f) => {
      if (!f.endsWith('thermal trip')) return true;
      const j = s.joints.find((x) => `${x.label} thermal trip` === f);
      return j ? j.temp >= LIMITS.jointTempWarn - 6 : false;
    });
    if (s.battery <= LIMITS.batteryWarn && !s.faults.includes('battery low')) s.faults.push('battery low');
    if (s.battery > LIMITS.batteryWarn) s.faults = s.faults.filter((f) => f !== 'battery low');
    if (s.battery <= LIMITS.batteryTrip && !s.faults.includes('battery critical')) {
      s.faults.push('battery critical');
      this.log('error', 'battery critical — auto-dock requested');
      if (!this.busy) this.dock();
    }

    this.tickMotion(dt);
  }

  private tickMotion(dt: number) {
    const a = this.active;
    if (!a) {
      this.flush();
      return;
    }
    a.t += dt;
    this.state.activeMotion = a.label;
    const r = a.progress(dt, this.state, a.t);
    const timedOut = a.duration > 0 && a.t >= a.duration;
    if (r || timedOut) {
      a.onAbort?.();
      const outcome = r ?? { ok: true, detail: `finished after ${a.t.toFixed(1)} s` };
      if (timedOut && !r) this.state.twist = { v: 0, w: 0 };
      a.resolve(outcome);
      this.active = null;
      this.log(outcome.ok ? 'info' : 'error', `${a.label}: ${outcome.detail}`);
      this.flush();
    }
  }
}

export type SimLogLevel = 'info' | 'warn' | 'error';
