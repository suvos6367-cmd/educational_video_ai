/* Onboard robotics + AI knowledge base. Answers concept questions with no
 * network and doubles as retrieval context for the optional LLM connector. */

export interface KnowledgeEntry {
  id: string;
  title: string;
  match: RegExp;
  tags: string[];
  body: string[];
  formula?: string;
  related?: string[];
}

export const KNOWLEDGE: KnowledgeEntry[] = [
  {
    id: 'fk',
    title: 'Forward kinematics',
    match: /forward\s+kinematics|\bfk\b|kinematic[s]?\s+chain/,
    tags: ['arm', 'math'],
    body: [
      'Forward kinematics maps joint angles to the pose of the end effector. You multiply the per-joint transforms down the chain: T = A1 · A2 · … · An.',
      'For my planar arm it reduces to vector addition of link lengths at cumulative joint angles — which is why FK is cheap and is the direction I solve on every frame for the display.',
    ],
    formula: 'p_tip = Σ Lᵢ·[cos(θ₁+…+θᵢ), sin(θ₁+…+θᵢ)]',
    related: ['ik', 'jacobian'],
  },
  {
    id: 'ik',
    title: 'Inverse kinematics',
    match: /inverse\s+kinematics|\bik\b|reach\s+a\s+point|solve\s+for\s+joint/,
    tags: ['arm', 'math'],
    body: [
      'Inverse kinematics goes the other way: given a desired end-effector pose, find joint angles that achieve it. It is under-determined for most arms, so we pick a solution using a cost — minimum motion, manipulability, or joint-limit margin.',
      'Analytic IK exists for 6-axis arms with a spherical wrist. Otherwise I use damped least squares: Δθ = Jᵀ(JJᵀ + λ²I)⁻¹Δx, where λ keeps the update sane near singularities.',
    ],
    formula: 'Δθ = Jᵀ (J Jᵀ + λ² I)⁻¹ Δx',
    related: ['jacobian', 'fk'],
  },
  {
    id: 'jacobian',
    title: 'Jacobian matrix',
    match: /jacobian|singularity|singular\s+configur|manipulability/,
    tags: ['math', 'arm'],
    body: [
      'The Jacobian J relates joint velocities to end-effector velocity: ẋ = J(θ)·θ̇. Its determinant collapsing toward zero marks a singularity — a configuration where some Cartesian direction is unreachable no matter how fast the joints spin.',
      'Manipulability w = √det(J Jᵀ) is the scalar I monitor; when it dips I re-route the joint path rather than push through and lose control of the tool.',
    ],
    formula: 'ẋ = J(θ) θ̇ ,  w = √det(J Jᵀ)',
    related: ['ik'],
  },
  {
    id: 'pid',
    title: 'PID control',
    match: /\bpid\b|proportional.*integral|control\s+loop|error\s+term|tuning\s+the\s+loop/,
    tags: ['control'],
    body: [
      'A PID controller drives the error to zero from three terms: proportional reacts to the present, integral to accumulated past error, derivative to predicted future error.',
      'u(t) = Kp·e + Ki·∫e dt + Kd·de/dt. In practice: raise Kp until it oscillates, add Kd to damp it, then a touch of Ki to kill steady-state offset — and always clamp the integral term to avoid windup on a stalled actuator.',
    ],
    formula: 'u = Kp·e(t) + Ki·∫e(τ)dτ + Kd·de/dt',
    related: ['estop', 'odom'],
  },
  {
    id: 'lidar',
    title: 'LiDAR and scan matching',
    match: /lidar|laser\s+scan|point\s+cloud|scan\s+match|\bslam\b/,
    tags: ['perception'],
    body: [
      'LiDAR fires narrow laser pulses and times the return, producing a range for each bearing — 360 rays on my unit at 6 m max range. Two consecutive scans can be aligned to estimate motion; that is scan matching.',
      'SLAM fuses that with odometry: the filter keeps a pose estimate, the map holds the landmarks, and each association updates both. Mapping errors compound, which is why loop closure matters.',
    ],
    formula: 'd = c·Δt / 2',
    related: ['odom', 'kalman'],
  },
  {
    id: 'odom',
    title: 'Odometry and drift',
    match: /odometry|\bodom\b|dead\s+reckoning|wheel\s+encoder|drift/,
    tags: ['navigation'],
    body: [
      'Differential-drive odometry integrates encoder deltas: Δx from wheel travel, Δθ from the difference between left and right wheels. It is smooth and completely self-referential, so errors are never corrected — they accumulate.',
      'Slipping on a cable or a scuffed floor biases it hardest. That is why I cross-check odometry against the dock beacon whenever I am within two metres of home.',
    ],
    formula: 'Δθ = (Δr − Δl) / L ,  Δs = (Δr + Δl) / 2',
    related: ['kalman', 'lidar'],
  },
  {
    id: 'kalman',
    title: 'Kalman filter',
    match: /kalman|bayesian\s+filter|sensor\s+fusion|state\s+estimate/,
    tags: ['math', 'perception'],
    body: [
      'A Kalman filter alternates a predict step (propagate the state and its uncertainty with the motion model) and an update step (blend in a measurement weighted by its uncertainty relative to ours).',
      'The gain K = P Hᵀ (H P Hᵀ + R)⁻¹ is exactly that weighting: noisy sensor, small gain; confident sensor, large gain. Extended Kalman handles non-linear models by linearising around the current estimate.',
    ],
    formula: 'K = P Hᵀ (H P Hᵀ + R)⁻¹',
    related: ['odom', 'lidar'],
  },
  {
    id: 'safety',
    title: 'Safety categories',
    match: /safety|iso\s*10218|iso\s*13849|cat\s*[34]|sil\s*[2-4]|speed\s+and\s+separation|power\s+and\s+force/,
    tags: ['safety', 'standard'],
    body: [
      'Industrial robot safety is built on ISO 10218 (robot design) plus ISO/TS 15066 for collaborative operation. Collaborative modes are: speed and separation monitoring, power and force limiting, hand-guiding, and monitored stop.',
      'Reliability is expressed as PL (Performance Level, ISO 13849) or SIL (IEC 62061). A safety function that stops the arm near a human is typically PL d / Cat 3 — a single fault must not remove protection.',
      'This console enforces a simplified version: joint limits, rate limits, a 4.2 m geofence, thermal trips, and a latched E-stop that requires an explicit reset.',
    ],
    related: ['estop'],
  },
  {
    id: 'estop',
    title: 'E-stop behaviour',
    match: /e-?stop|emergency\s+stop|category\s+0|category\s+1/,
    tags: ['safety'],
    body: [
      'Category 0 stop removes power immediately and lets the arm fall to a mechanical stop — fastest, least controlled. Category 1 keeps power long enough to run a controlled deceleration, then removes it, and requires monitoring that the stop completed.',
      'A latched E-stop stays engaged until someone with eyes on the cell resets it. That is why saying "resume" does nothing until I confirm the latch is clear.',
    ],
    related: ['safety'],
  },
  {
    id: 'grippers',
    title: 'Grippers and force control',
    match: /gripper|end\s+effector|suction|force\s+control|grasp\s+force|tactile/,
    tags: ['arm'],
    body: [
      'Position-controlled grippers are simple but crush or drop fragile parts. Force-limited grasping closes until sensed current — a proxy for contact force — reaches the threshold, then holds.',
      'Rule of thumb for a parallel jaw: grasp force ≈ μ·F_normal·n_fingers, so a rubberized pad at 0.6 friction lets you hold six times the weight a polished steel pad would at the same clamp force.',
    ],
    formula: 'F_hold ≤ μ · N · n',
    related: ['safety'],
  },
  {
    id: 'agi',
    title: 'What "AGI" actually claims',
    match: /\bagi\b|artificial\s+general\s+intelligence|superintelligen|sentien?t|conscious/,
    tags: ['ai', 'honesty'],
    body: [
      'AGI means general problem-solving at human breadth across unseen domains — reasoning, transfer, planning, self-improvement. Today\'s systems demonstrate impressive slices of that, but no deployed system meets the bar, and the benchmark itself is contested.',
      'So: I am an assistant with an agentic shape — perception, memory, planning, tool use, actuation — wrapped around language and a deterministic intent core. Competent within that envelope, and honest that the envelope is real.',
      'The useful question for a robot platform is not "is it AGI" but "what does it do when it is wrong" — which is why the safety layer here is separate from the model.',
    ],
    related: ['llm-limits'],
  },
  {
    id: 'llm-limits',
    title: 'LLM limits in a control loop',
    match: /hallucinat|llm\s+(limit|problem|risk)|why\s+not\s+just\s+the\s+model|grounding|tool\s+use|agent\s+loop/,
    tags: ['ai'],
    body: [
      'Language models are excellent at phrasing and decomposition, unreliable at state. They will happily command a joint to 400°, and they cannot see that the arm already hit the limit.',
      'The sound architecture puts the model behind a validator: parse intent → check against the real robot state and safety envelope → actuate → report. That is exactly the pipeline in this console; the LLM never gets direct authority over a motor.',
    ],
    related: ['agi', 'safety'],
  },
  {
    id: 'rl',
    title: 'Reinforcement learning for robots',
    match: /reinforcement\s+learning|\brl\b|policy\s+gradient|sim\s*[-\s]?\s*to\s*[-\s]?\s*real|reward/,
    tags: ['ai'],
    body: [
      'RL optimises a policy against a reward signal. For manipulation, sim-to-real transfer is standard: train massively parallel policies in simulation, randomise friction, mass, latency and camera exposure, then fine-tune on hardware.',
      'The failure mode is reward hacking — the policy finds a loophole that scores well and does something you did not want. Keep rewards physical (success, cycle time, energy) and audit with a held-out task set.',
    ],
    related: ['llm-limits'],
  },
  {
    id: 'torque',
    title: 'Torque, gears and thermal limits',
    match: /torque|gear\s*box|reducer|backdriv|stall|current\s+limit|motor\s+heat/,
    tags: ['hardware'],
    body: [
      'Motors produce limited torque at speed, so harmonic drives or planetary reducers trade RPM for torque — at the cost of backdrivability. A high-ratio harmonic drive feels stiff; a low-ratio planetary can be pushed by hand, which is what makes power-and-force-limiting collisions survivable.',
      'Continuous torque is bounded by winding temperature, not peak torque. That is exactly what my per-joint thermal model tracks, tripping the axis at 78 °C and holding it until it cools back under the warn threshold.',
    ],
    formula: 'τ = kₜ · I ,  P_heat = I² · R',
    related: ['grippers', 'safety'],
  },
  {
    id: 'ros',
    title: 'ROS 2 and rosbridge',
    match: /\brobot\s+operating\s+system\b|\broc\b|ros\s*2?|rosbridge|topic|publisher|qos|\btf2?\b/,
    tags: ['software'],
    body: [
      'ROS is a messaging layer plus tooling: nodes exchange typed messages over topics (many-to-many, asynchronous) or services / actions (request-response, long-running goals). ROS 2 moved transport to DDS so QoS, discovery and security are configurable per topic.',
      'rosbridge exposes the same graph over JSON on a WebSocket — subscribe, publish, advertise, call_service. That is the protocol this console speaks, which is how a browser tab can drive a real arm.',
    ],
    related: ['odom', 'agi'],
  },
  {
    id: 'wake',
    title: 'Wake word and ASR',
    match: /wake\s*word|speech\s+to\s+text|\basr\b|recognition|voice\s+input|stt/,
    tags: ['voice'],
    body: [
      'Speech recognition in the browser uses Web Speech API streaming, which sends audio to the platform service. Wake-word detection runs locally and cheaply first: a small keyword model listens for "Jarvis" and only then opens the recognizer window.',
      'Practical tips: dictate numbers as digits ("45 degrees" beats "forty five degrees"), and pause briefly at clause boundaries — chunking errors are the main source of wrong intent on a long command.',
    ],
    related: ['llm-limits'],
  },
  {
    id: 'nav',
    title: 'Navigation and costmaps',
    match: /navigation|costmap|\bnav2\b|planner|\ba\*\b|dwa|trajectory\s+rollout|recovery/,
    tags: ['navigation'],
    body: [
      'Mobile manipulation stacks separate global planning from local: a topological or grid plan gets you in the right region, then a local planner (DWA or TEB) samples velocity trajectories and scores them against an inflated costmap for clearance, goal heading and cost.',
      'My onboard version is a reactive version of the same idea — taper speed inside 0.8 m of any forward return, rotate to reduce bearing error, and hand back a fault rather than collide.',
    ],
    related: ['lidar', 'odom'],
  },
];

export function searchKnowledge(input: string, limit = 3): KnowledgeEntry[] {
  const q = input.toLowerCase();
  const scored = KNOWLEDGE.map((e) => {
    let s = 0;
    if (e.match.test(q)) s += 3;
    const words = q.split(/[^a-z0-9]+/).filter((w) => w.length > 3);
    e.tags.forEach((t) => {
      if (q.includes(t)) s += 1.5;
    });
    words.forEach((w) => {
      if (e.title.toLowerCase().includes(w)) s += 1.2;
      if (e.body.join(' ').toLowerCase().includes(w)) s += 0.35;
    });
    return { e, s };
  })
    .filter((x) => x.s > 0.8)
    .sort((a, b) => b.s - a.s);
  return scored.slice(0, limit).map((x) => x.e);
}

export function knowledgeDigest(query: string, budget = 900): string {
  return searchKnowledge(query, 2)
    .map((e) => `${e.title}: ${e.body.join(' ')}`)
    .join('\n')
    .slice(0, budget);
}
