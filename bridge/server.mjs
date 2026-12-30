#!/usr/bin/env node
/**
 * J.A.R.V.I.S. robot bridge — a rosbridge-style WebSocket endpoint.
 *
 *   npm run bridge            # listen on :8090
 *
 * The browser console proxies /rosbridge -> ws://127.0.0.1:8090 (see vite.config.ts),
 * so the UI keeps talking same-origin. To drive real hardware, stand up
 * rosbridge_suite (`ros2 launch rosbridge_server rosbridge_websocket_launch.xml`)
 * on the robot and repoint the proxy target: it speaks the same op envelope.
 *
 * Protocol implemented here:
 *   { op: 'subscribe' | 'unsubscribe', topic }
 *   { op: 'advertise' | 'unadvertise', topic }
 *   { op: 'publish', topic, msg }
 *   { op: 'call_service', id, service, args }  -> { op: 'service_response', id, result }
 *
 * Safety contract mirrored on this side: joint limits, speed caps, a geofence, and a
 * latched E-stop that ignores motion until an explicit reset.
 */
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.BRIDGE_PORT || 8090);
const HZ = 20;

const LIMITS = { maxLinear: 1.2, maxAngular: 1.6, geofence: 4.2, jointTrip: 78 };
const JOINTS = {
  base_pan: [-180, 180],
  shoulder: [-95, 95],
  elbow: [-135, 135],
  wrist_pitch: [-90, 90],
  wrist_roll: [-180, 180],
  gripper: [0, 90],
};
const POSES = {
  home: { base_pan: 0, shoulder: 18, elbow: -34, wrist_pitch: 8, wrist_roll: 0, gripper: 90 },
  wave: { base_pan: 0, shoulder: 72, elbow: -118, wrist_pitch: 34, wrist_roll: 0, gripper: 90 },
  grasp: { base_pan: 0, shoulder: -58, elbow: 62, wrist_pitch: 34, wrist_roll: 0, gripper: 6 },
  stow: { base_pan: 0, shoulder: 4, elbow: -132, wrist_pitch: 44, wrist_roll: -20, gripper: 2 },
  inspect: { base_pan: 0, shoulder: 44, elbow: -52, wrist_pitch: -28, wrist_roll: 0, gripper: 60 },
  handshake: { base_pan: 24, shoulder: 30, elbow: -70, wrist_pitch: 12, wrist_roll: 70, gripper: 74 },
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrap180 = (d) => (((d + 180) % 360) + 360) % 360 - 180;

const world = {
  pose: { x: 0, y: 0, theta: 0 },
  twist: { v: 0, w: 0 },
  joints: Object.entries(JOINTS).map(([key, [min, max]]) => ({ key, min, max, pos: key === 'gripper' ? 90 : key === 'shoulder' ? 18 : key === 'elbow' ? -34 : 0, vel: 0, target: 0, temp: 30 })),
  battery: 88,
  cpu: 14,
  mode: 'auto',
  estop: false,
  faults: [],
  frame: 0,
  started: Date.now(),
};
world.joints.forEach((j) => (j.target = j.pos));

const obstacles = [
  { x: 0, y: -2.4, r: 0.34, kind: 'dock' },
  { x: 1.6, y: 1.1, r: 0.3, kind: 'crate' },
  { x: -2.1, y: 0.7, r: 0.26, kind: 'crate' },
  { x: 2.6, y: -1.4, r: 0.22, kind: 'pillar' },
  { x: -0.9, y: 2.4, r: 0.28, kind: 'human' },
];

function lidar() {
  const out = new Array(360);
  for (let i = 0; i < 360; i++) {
    const a = (i / 360) * Math.PI * 2;
    let best = 6;
    for (const o of obstacles) {
      const dx = o.x - world.pose.x;
      const dy = o.y - world.pose.y;
      const proj = dx * Math.cos(a) + dy * Math.sin(a);
      if (proj <= 0) continue;
      const perp = Math.abs(-dx * Math.sin(a) + dy * Math.cos(a));
      if (perp > o.r) continue;
      const hit = proj - Math.sqrt(Math.max(0, o.r * o.r - perp * perp));
      if (hit < best) best = hit;
    }
    out[i] = Math.max(0.08, best + (Math.random() - 0.5) * 0.03);
  }
  return out;
}

function tick(dt) {
  world.frame++;
  if (world.estop) world.twist = { v: 0, w: 0 };

  for (const j of world.joints) {
    const err = j.target - j.pos;
    if (Math.abs(err) < 0.05) {
      j.vel = 0;
      j.temp = Math.max(28, j.temp - dt * 1.7);
      continue;
    }
    const cap = j.key === 'gripper' ? 150 : 120 * (world.mode === 'safe' ? 0.4 : 1);
    const want = clamp(err * 3.4, -cap, cap);
    j.vel += (want - j.vel) * Math.min(1, dt * 9);
    j.pos = j.key === 'gripper' ? clamp(j.pos + j.vel * dt, 0, 90) : wrap180(j.pos + j.vel * dt);
    j.temp = Math.min(LIMITS.jointTrip + 6, j.temp + dt * ((Math.abs(j.vel) / cap) * 4 - 1.1));
  }

  const v = world.twist.v;
  const w = world.twist.w;
  if (Math.abs(v) > 1e-4 || Math.abs(w) > 1e-4) {
    const theta = world.pose.theta + w * dt;
    const nx = world.pose.x + Math.cos(theta) * v * dt;
    const ny = world.pose.y + Math.sin(theta) * v * dt;
    if (Math.hypot(nx, ny) <= LIMITS.geofence) {
      world.pose = { x: nx, y: ny, theta };
    } else {
      world.twist = { v: 0, w: 0 };
      log('geofence reached on the wire — halting');
    }
  }
  world.battery = Math.max(0, world.battery - dt * (0.02 + Math.abs(v) * 0.05));
  world.cpu = clamp(12 + Math.abs(v) * 22 + world.joints.filter((j) => Math.abs(j.vel) > 1).length * 6, 8, 96);
}

const clients = new Set();

function frame() {
  const msg = {
    type: 'state',
    pose: { ...world.pose },
    twist: { ...world.twist },
    joints: world.joints.map(({ key, pos, vel, temp }) => ({ key, pos, vel: Math.round(vel * 10) / 10, temp: Math.round(temp * 10) / 10 })),
    battery: Math.round(world.battery * 10) / 10,
    cpu: Math.round(world.cpu),
    mode: world.mode,
    lidar: lidar().map((d) => Math.round(d * 100) / 100),
    faults: world.faults,
    frameRate: HZ,
    busRate: HZ * 2,
    ts: Date.now(),
    frameId: world.frame,
  };
  const packet = JSON.stringify({ op: 'publish', topic: '/jarvis/state', msg });
  clients.forEach((c) => c.readyState === 1 && c.send(packet));
}

function fault(text) {
  const packet = JSON.stringify({ op: 'publish', topic: '/jarvis/fault', msg: text });
  clients.forEach((c) => c.readyState === 1 && c.send(packet));
  log(`FAULT  ${text}`);
}

function apply(action) {
  if (!action || typeof action !== 'object') return;
  const estopped = world.estop && action.kind !== 'estop';
  if (estopped && action.kind !== 'stop') return fault('E-STOP latched — motion ignored until reset');

  switch (action.kind) {
    case 'twist': {
      const cap = world.mode === 'safe' ? 0.42 : 1;
      world.twist = { v: clamp(action.v, -1.2, 1.2) * cap, w: clamp(action.w, -1.6, 1.6) * cap };
      break;
    }
    case 'stop':
      world.twist = { v: 0, w: 0 };
      break;
    case 'joint': {
      const j = world.joints.find((x) => x.key === action.key);
      if (!j) return fault(`unknown joint ${action.key}`);
      j.target = j.key === 'gripper' ? clamp(action.target, 0, 90) : wrap180(action.target);
      j.target = clamp(j.target, j.min, j.max);
      break;
    }
    case 'pose': {
      const preset = POSES[action.name];
      if (!preset) return fault(`unknown pose ${action.name}`);
      world.joints.forEach((j) => {
        if (preset[j.key] !== undefined) j.target = clamp(preset[j.key], j.min, j.max);
      });
      break;
    }
    case 'grip': {
      const j = world.joints.find((x) => x.key === 'gripper');
      if (j) j.target = action.close ? 4 : 90;
      break;
    }
    case 'goto': {
      const d = Math.hypot(action.x, action.y);
      const k = d > LIMITS.geofence ? LIMITS.geofence / d : 1;
      world.goto = { x: action.x * k, y: action.y * k };
      break;
    }
    case 'mode':
      world.mode = ['auto', 'safe', 'teleop', 'estop'].includes(action.mode) ? action.mode : world.mode;
      if (world.mode === 'estop') world.estop = true;
      break;
    case 'estop':
      world.estop = Boolean(action.engage);
      world.mode = world.estop ? 'estop' : 'safe';
      world.twist = { v: 0, w: 0 };
      world.joints.forEach((j) => (j.target = j.pos));
      if (!world.estop) log('E-STOP reset — safe mode');
      else fault('E-STOP engaged — axes zeroed');
      break;
    case 'scan':
      world.cpu = clamp(world.cpu + 18, 8, 96);
      break;
    default:
      fault(`unhandled action ${action.kind}`);
  }
}

// nav servo on the wire side for 'goto' goals
setInterval(() => {
  if (!world.goto || world.estop) return;
  const dx = world.goto.x - world.pose.x;
  const dy = world.goto.y - world.pose.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.12) {
    world.twist = { v: 0, w: 0 };
    world.goto = null;
    return;
  }
  const heading = wrap180((Math.atan2(dy, dx) * 180) / Math.PI - (world.pose.theta * 180) / Math.PI);
  world.twist = { v: clamp(dist * 0.8, 0, 0.65), w: clamp((heading * Math.PI) / 180 / 0.6, -1.6, 1.6) };
}, 100);

let last = Date.now();
setInterval(() => {
  const now = Date.now();
  tick(Math.min(0.1, (now - last) / 1000));
  last = now;
  frame();
}, 1000 / HZ);

function log(line) {
  console.log(`\x1b[36m[bridge]\x1b[0m ${new Date().toISOString().slice(11, 19)}  ${line}`);
}

const wss = new WebSocketServer({ port: PORT, host: '0.0.0.0' });
log(`rosbridge-compatible endpoint listening on ws://0.0.0.0:${PORT}`);
log(`robot ATLAS-7 simulated on the wire · ${HZ} Hz · geofence ${LIMITS.geofence} m`);

wss.on('connection', (ws) => {
  clients.add(ws);
  log(`client connected (${clients.size} live)`);
  ws.send(JSON.stringify({ op: 'status', status: 'ready', name: 'ATLAS-7', ros: 'jarvis-bridge/1.0' }));
  ws.on('message', (raw) => {
    let m;
    try {
      m = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (m.op === 'publish' && m.topic === '/jarvis/action') apply(m.msg);
    if (m.op === 'call_service' && m.service === '/jarvis/ping') {
      ws.send(JSON.stringify({ op: 'service_response', id: m.id, service: m.service, result: { ok: true, t0: m.args?.t0, uptime: (Date.now() - world.started) / 1000 } }));
    }
    if (m.op === 'subscribe') {
      log(`subscribe ${m.topic}`);
      if (m.topic === '/jarvis/state') ws.send(JSON.stringify({ op: 'publish', topic: m.topic, msg: { frameId: world.frame } }));
    }
  });
  ws.on('close', () => {
    clients.delete(ws);
    log(`client left (${clients.size} live)`);
  });
});

process.on('SIGINT', () => {
  log('shutting down');
  process.exit(0);
});
