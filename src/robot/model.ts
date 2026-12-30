import type { Joint, Obstacle, RobotMode, RobotState, SafetyReport } from '../core/types';

/* ------------------------------------------------------------------ *
 * Joint topology — a 6-axis arm on a differentially driven base.
 * ------------------------------------------------------------------ */

export const JOINT_SPECS: Array<Pick<Joint, 'key' | 'label' | 'unit' | 'min' | 'max' | 'pos'>> = [
  { key: 'base_pan', label: 'Base Pan', unit: 'deg', min: -180, max: 180, pos: 0 },
  { key: 'shoulder', label: 'Shoulder', unit: 'deg', min: -95, max: 95, pos: 18 },
  { key: 'elbow', label: 'Elbow', unit: 'deg', min: -135, max: 135, pos: -34 },
  { key: 'wrist_pitch', label: 'Wrist', unit: 'deg', min: -90, max: 90, pos: 8 },
  { key: 'wrist_roll', label: 'Roll', unit: 'deg', min: -180, max: 180, pos: 0 },
  { key: 'gripper', label: 'Gripper', unit: 'mm', min: 0, max: 90, pos: 90 },
];

export const ARM_SEGMENTS = [0.34, 0.3, 0.16]; // shoulder, elbow, wrist link lengths (m)

export const LIMITS = {
  maxLinear: 1.2, // m/s
  maxAngular: 1.6, // rad/s
  geofence: 4.2, // m from home datum
  maxJointSpeed: 120, // deg/s
  maxPayload: 2.5, // kg
  jointTempWarn: 62,
  jointTempTrip: 78,
  batteryWarn: 20,
  batteryTrip: 8,
};

export const DOCK = { x: 0, y: -2.4 };

export const POSES: Record<string, Record<string, number>> = {
  home: { base_pan: 0, shoulder: 18, elbow: -34, wrist_pitch: 8, wrist_roll: 0, gripper: 90 },
  wave: { base_pan: 0, shoulder: 72, elbow: -118, wrist_pitch: 34, wrist_roll: 0, gripper: 90 },
  grasp: { base_pan: 0, shoulder: -58, elbow: 62, wrist_pitch: 34, wrist_roll: 0, gripper: 6 },
  stow: { base_pan: 0, shoulder: 4, elbow: -132, wrist_pitch: 44, wrist_roll: -20, gripper: 2 },
  inspect: { base_pan: 0, shoulder: 44, elbow: -52, wrist_pitch: -28, wrist_roll: 0, gripper: 60 },
  handshake: { base_pan: 24, shoulder: 30, elbow: -70, wrist_pitch: 12, wrist_roll: 70, gripper: 74 },
};

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clampSpeed = (v: number, cap: number) => clamp(v, -Math.abs(cap), Math.abs(cap));
export const wrap180 = (deg: number) => {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
};

export function seedObstacles(): Obstacle[] {
  return [
    { id: 'dock-1', x: DOCK.x, y: DOCK.y, r: 0.34, kind: 'dock' },
    { id: 'crate-a', x: 1.6, y: 1.1, r: 0.3, kind: 'crate' },
    { id: 'crate-b', x: -2.1, y: 0.7, r: 0.26, kind: 'crate' },
    { id: 'pillar-1', x: 2.6, y: -1.4, r: 0.22, kind: 'pillar' },
    { id: 'human-1', x: -0.9, y: 2.4, r: 0.28, kind: 'human' },
    { id: 'debris-1', x: 0.7, y: -0.6, r: 0.14, kind: 'debris' },
    { id: 'crate-c', x: -1.4, y: -1.8, r: 0.24, kind: 'crate' },
  ];
}

export function createRobot(name = 'ATLAS-7'): RobotState {
  return {
    name,
    mode: 'auto',
    online: true,
    source: 'simulator',
    battery: 96,
    powerDraw: 42,
    cpu: 12,
    memory: 34,
    frameRate: 30,
    busRate: 200,
    latencyMs: 9,
    uptimeS: 0,
    pose: { x: 0, y: 0, theta: 0 },
    twist: { v: 0, w: 0 },
    joints: JOINT_SPECS.map((j) => ({ ...j, vel: 0, target: j.pos, temp: 31 })),
    payload: 0,
    holding: null,
    obstacles: seedObstacles(),
    lidar: new Float32Array(360).fill(6),
    sweep: 0,
    odomTrail: [{ x: 0, y: 0 }],
    faults: [],
    estopLatched: false,
    linkQuality: 1,
    activeMotion: null,
  };
}

/* ------------------------------------------------------------------ *
 * Safety envelope — every motion request passes through here.
 * ------------------------------------------------------------------ */

export function guardTwist(
  state: RobotState,
  v: number,
  w: number,
  mode: RobotMode = state.mode,
): SafetyReport & { v: number; w: number } {
  const reasons: string[] = [];
  if (state.estopLatched || mode === 'estop') {
    return { ok: false, action: 'blocked', reasons: ['E-STOP latched — reset required'], v: 0, w: 0 };
  }
  if (!state.online) {
    return { ok: false, action: 'blocked', reasons: ['robot link offline'], v: 0, w: 0 };
  }
  let lv = v;
  let lw = w;
  const capV = mode === 'safe' ? LIMITS.maxLinear * 0.35 : LIMITS.maxLinear;
  const capW = mode === 'safe' ? LIMITS.maxAngular * 0.4 : LIMITS.maxAngular;
  if (Math.abs(lv) > capV) {
    reasons.push(`linear speed clamped ${lv.toFixed(2)}→${clamp(lv, -capV, capV).toFixed(2)} m/s`);
    lv = clamp(lv, -capV, capV);
  }
  if (Math.abs(lw) > capW) {
    reasons.push(`yaw rate clamped ${lw.toFixed(2)}→${clamp(lw, -capW, capW).toFixed(2)} rad/s`);
    lw = clamp(lw, -capW, capW);
  }
  if (state.battery <= LIMITS.batteryTrip) {
    return {
      ok: false,
      action: 'blocked',
      reasons: [`battery ${state.battery.toFixed(0)}% below trip threshold ${LIMITS.batteryTrip}%`],
      v: 0,
      w: 0,
    };
  }
  if (state.battery <= LIMITS.batteryWarn && Math.abs(lv) > capV * 0.5) {
    reasons.push(`battery ${state.battery.toFixed(0)}% — speed limited to 50%`);
    lv *= 0.5;
  }
  const overheated = state.joints.find((j) => j.temp >= LIMITS.jointTempTrip);
  if (overheated) {
    return {
      ok: false,
      action: 'blocked',
      reasons: [`${overheated.label} at ${overheated.temp.toFixed(0)}°C — thermal trip, cooling`],
      v: 0,
      w: 0,
    };
  }
  return {
    ok: true,
    action: reasons.length ? 'clamped' : 'allowed',
    reasons,
    v: lv,
    w: lw,
  };
}

export function guardJointTarget(state: RobotState, key: string, target: number): SafetyReport & { value: number } {
  const joint = state.joints.find((j) => j.key === key);
  if (!joint) return { ok: false, action: 'blocked', reasons: [`no such joint "${key}"`], value: target };
  if (state.estopLatched) return { ok: false, action: 'blocked', reasons: ['E-STOP latched — reset required'], value: joint.pos };
  const value = wrap180(target);
  const clamped = clamp(value, joint.min, joint.max);
  const reasons: string[] = [];
  if (clamped !== value) {
    reasons.push(`${joint.label} clamped to ${clamped.toFixed(0)}${joint.unit === 'mm' ? 'mm' : '°'} (range ${joint.min}…${joint.max})`);
  }
  if (state.mode === 'safe' && joint.unit === 'mm') reasons.push('safe mode: gripper motion rate-limited');
  return { ok: true, action: reasons.length ? 'clamped' : 'allowed', reasons, value: clamped };
}

export function insideGeofence(_state: RobotState | null, x: number, y: number) {
  return Math.hypot(x, y) <= LIMITS.geofence;
}

/* ------------------------------------------------------------------ *
 * Forward kinematics for the planar arm view.
 * ------------------------------------------------------------------ */

export const armForward = (joints: Joint[]) => {
  const get = (k: string) => joints.find((j) => j.key === k)?.pos ?? 0;
  const a1 = get('shoulder');
  const a2 = a1 + get('elbow');
  const a3 = a2 + get('wrist_pitch');
  const rad = (d: number) => (d * Math.PI) / 180;
  const p0 = { x: 0, y: 0 };
  const p1 = { x: p0.x + ARM_SEGMENTS[0] * Math.cos(rad(a1)), y: p0.y + ARM_SEGMENTS[0] * Math.sin(rad(a1)) };
  const p2 = {
    x: p1.x + ARM_SEGMENTS[1] * Math.cos(rad(a2)),
    y: p1.y + ARM_SEGMENTS[1] * Math.sin(rad(a2)),
  };
  const p3 = {
    x: p2.x + ARM_SEGMENTS[2] * Math.cos(rad(a3)),
    y: p2.y + ARM_SEGMENTS[2] * Math.sin(rad(a3)),
  };
  return { p0, p1, p2, tip: p3, angle: a3 };
}

/* ------------------------------------------------------------------ *
 * Simulated lidar raycast against the obstacle field.
 * ------------------------------------------------------------------ */

export function castLidar(state: RobotState): Float32Array {
  const out = state.lidar;
  const { x, y } = state.pose;
  for (let i = 0; i < out.length; i++) {
    const a = (i / out.length) * Math.PI * 2;
    let best = 6;
    const cx = Math.cos(a);
    const sy = Math.sin(a);
    for (const o of state.obstacles) {
      const dx = o.x - x;
      const dy = o.y - y;
      const proj = dx * cx + dy * sy;
      if (proj <= 0) continue;
      const perp = Math.abs(-dx * sy + dy * cx);
      if (perp > o.r) continue;
      const hit = proj - Math.sqrt(Math.max(0, o.r * o.r - perp * perp));
      if (hit < best) best = hit;
    }
    const noise = (Math.random() - 0.5) * 0.03;
    out[i] = Math.max(0.08, best + noise);
  }
  return out;
}

export function nearestObstacleAhead(state: RobotState, coneDeg = 40): { dist: number; obstacle: Obstacle } | null {
  const half = coneDeg / 2;
  let dist = Infinity;
  let hit: Obstacle | null = null;
  for (const o of state.obstacles) {
    const dx = o.x - state.pose.x;
    const dy = o.y - state.pose.y;
    const d = Math.hypot(dx, dy) - o.r;
    const bearing = wrap180((Math.atan2(dy, dx) * 180) / Math.PI - (state.pose.theta * 180) / Math.PI);
    if (Math.abs(bearing) <= half && d < dist) {
      dist = d;
      hit = o;
    }
  }
  return hit ? { dist, obstacle: hit } : null;
}
