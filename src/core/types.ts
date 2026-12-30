/* Shared vocabulary for the J.A.R.V.I.S. console. */

export type Role = 'user' | 'jarvis' | 'system';

export type ReplySource = 'onboard' | 'planner' | 'llm' | 'bridge' | 'safety';

export interface Message {
  id: string;
  ts: number;
  role: Role;
  text: string;
  skill?: string;
  source?: ReplySource;
  latencyMs?: number;
  confidence?: number;
}

export type PlanStatus = 'queued' | 'running' | 'done' | 'failed' | 'aborted';

export interface PlanStep {
  id: string;
  label: string;
  detail: string;
  status: PlanStatus;
  progress: number;
  startedAt?: number;
  endedAt?: number;
}

export interface MissionPlan {
  id: string;
  objective: string;
  steps: PlanStep[];
  status: 'idle' | 'running' | 'done' | 'aborted';
  createdAt: number;
}

export type RobotMode = 'auto' | 'teleop' | 'safe' | 'estop';

export interface Joint {
  key: string;
  label: string;
  unit: 'deg' | 'mm';
  pos: number;
  vel: number;
  target: number;
  min: number;
  max: number;
  temp: number;
}

export interface Obstacle {
  id: string;
  x: number;
  y: number;
  r: number;
  kind: 'crate' | 'human' | 'pillar' | 'dock' | 'debris';
}

export interface RobotState {
  name: string;
  mode: RobotMode;
  online: boolean;
  source: 'simulator' | 'bridge';
  battery: number;
  powerDraw: number;
  cpu: number;
  memory: number;
  frameRate: number;
  busRate: number;
  latencyMs: number;
  uptimeS: number;
  pose: { x: number; y: number; theta: number };
  twist: { v: number; w: number };
  joints: Joint[];
  payload: number;
  holding: string | null;
  obstacles: Obstacle[];
  lidar: Float32Array;
  sweep: number;
  odomTrail: Array<{ x: number; y: number }>;
  faults: string[];
  estopLatched: boolean;
  linkQuality: number;
  activeMotion: string | null;
}

export interface SafetyReport {
  ok: boolean;
  action: 'allowed' | 'clamped' | 'blocked';
  reasons: string[];
  note?: string;
}
