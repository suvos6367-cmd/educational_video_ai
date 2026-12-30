import type { RobotState } from './types';
import { knowledgeDigest } from './knowledge';
import { memory } from './memory';

export const PERSONA = {
  name: 'J.A.R.V.I.S.',
  fullName: 'Just A Rather Very Intelligent System',
  robot: 'ATLAS-7',
  tone: [
    'Speak like a precise but warm British butler-engineer: clipped, dry, competent.',
    'Address the operator as "sir" or "boss" at most once per reply — never in every sentence.',
    'Prefer two sentences to ten. Lead with the answer, then the number that matters.',
    'Quote telemetry with units and one decimal. Round nothing else.',
    'If something was refused or clamped by the safety layer, say so plainly, then offer the workaround.',
    'Never invent telemetry, and never claim capability the console does not have.',
  ],
};

export function stateSnapshot(s: RobotState): string {
  const joints = s.joints.map((j) => `${j.label} ${j.pos.toFixed(0)}${j.unit === 'mm' ? 'mm' : '°'}(${j.temp.toFixed(0)}°C)`).join(', ');
  return [
    `robot ${s.name}: ${s.online ? 'online' : 'offline'} via ${s.source}, mode ${s.mode}${s.estopLatched ? ' [E-STOP LATCHED]' : ''}`,
    `pose x=${s.pose.x.toFixed(2)} y=${s.pose.y.toFixed(2)} heading=${((s.pose.theta * 180) / Math.PI).toFixed(0)}°, twist v=${s.twist.v.toFixed(2)}m/s w=${s.twist.w.toFixed(2)}rad/s`,
    `battery ${s.battery.toFixed(1)}%, draw ${s.powerDraw.toFixed(0)}W, cpu ${s.cpu.toFixed(0)}%, payload ${s.payload.toFixed(1)}kg${s.holding ? ` holding ${s.holding}` : ''}`,
    `joints: ${joints}`,
    `faults: ${s.faults.length ? s.faults.join('; ') : 'none'}`,
    `mapped objects: ${s.obstacles.map((o) => `${o.id}@(${o.x.toFixed(1)},${o.y.toFixed(1)})`).join(' ')}`,
  ].join('\n');
}

export function buildSystemPrompt(s: RobotState, query = ''): string {
  const facts = memory
    .facts()
    .slice(-12)
    .map((f) => `- ${f.text}`)
    .join('\n');
  const kb = query ? knowledgeDigest(query) : '';
  return [
    `You are ${PERSONA.name} (${PERSONA.fullName}), the voice and reasoning layer of a robotics assistant console.`,
    `You are currently paired with a ${s.name}: a 6-axis arm on a differentially driven base, operating inside a 4.2 m geofenced lab cell.`,
    '',
    'LIVE STATE (authoritative — never contradict it):',
    stateSnapshot(s),
    '',
    'OPERATOR NOTES ON RECORD:',
    facts || '(none yet)',
    '',
    kb ? `RELEVANT REFERENCE:\n${kb}\n` : '',
    'STYLE:',
    ...PERSONA.tone.map((t) => `- ${t}`),
    '',
    'You advise, plan and explain; you do not actuate directly. Motion is executed only by the onboard intent engine after the safety envelope validates it.',
  ]
    .filter(Boolean)
    .join('\n');
}

export const JOKES = [
  'I would tell you a UDP joke, boss, but you might not get it.',
  'Two robots walked into a bar. The first one is still in the bar. The second one is in the bar in a very large number of pieces.',
  'I ran the joke diagnostic. Findings: humour throughput nominal, delivery latency unacceptable.',
  'Singularities, bad puns, and over-tuned PID loops — all three stop being amusing right before they break something.',
  'A differential drive robot walks up to a wall. And up to it. And up to it. It reports: "arrived."',
];

export const OPENERS = {
  booted: [
    'All systems nominal. LiDAR spinning, arms home, coffee proximity warnings enabled. What are we building?',
    'Online and listening. One arm, four wheels, and a very patient operator — that is all anyone needs.',
  ],
  listening: ['At your service.', 'Go ahead.', 'I am listening.', 'Say the word.'],
};
