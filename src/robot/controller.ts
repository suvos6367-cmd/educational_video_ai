import type { RobotState, RobotMode } from '../core/types';
import type { Outcome, Motion } from './sim';
import { RobotSim } from './sim';
import type { BridgeClient, RobotAction } from './bridge';
import { LIMITS, POSES, clamp, guardTwist, wrap180 } from './model';

/**
 * One action vocabulary, two backends. When the rosbridge link is live the same
 * commands are published as JSON and we wait for the reported state to converge;
 * otherwise the onboard simulator integrates them locally. The assistant never
 * knows which is which.
 */
export class RobotController {
  bridge: BridgeClient | null = null;
  private bridgeMotion = 0;

  constructor(public sim: RobotSim = new RobotSim()) {}

  get state(): RobotState {
    return this.sim.state;
  }

  get name() {
    return this.state.name;
  }

  get remote() {
    return this.state.source === 'bridge';
  }

  setRemote(on: boolean) {
    this.state.source = on ? 'bridge' : 'simulator';
  }

  async run(action: RobotAction): Promise<Outcome> {
    if (this.remote && this.bridge) {
      const sent = this.bridge.publish(action);
      if (!sent) {
        this.sim.log('warn', 'link not open — falling back to onboard simulation');
        return this.local(action);
      }
      return this.awaitConvergence(action);
    }
    return this.local(action);
  }

  private async local(action: RobotAction): Promise<Outcome> {
    let m: Motion;
    switch (action.kind) {
      case 'twist':
        m = this.sim.drive(action.v, action.w, 1.4);
        break;
      case 'goto':
        m = this.sim.goto(action.x, action.y);
        break;
      case 'joint':
        m = this.sim.moveJoint(action.key, action.target);
        break;
      case 'pose':
        m = this.sim.pose(action.name);
        break;
      case 'mode':
        this.sim.setMode(action.mode);
        return { ok: true, detail: `mode ${action.mode}` };
      case 'estop':
        action.engage ? this.sim.eStop() : this.sim.resetEStop();
        return { ok: true, detail: action.engage ? 'E-STOP latched' : 'E-STOP reset' };
      case 'scan':
        m = this.sim.scan(Math.max(1, Math.round(action.turns || 1)));
        break;
      case 'grip':
        m = this.sim.grip(action.close);
        break;
      case 'stop':
      default:
        this.sim.stopDrive();
        this.sim.abortAll('operator stop');
        return { ok: true, detail: 'all axes held' };
    }
    return m.done;
  }

  /** Remote echo-wait: trust the reported state, not our own guess. */
  private awaitConvergence(action: RobotAction): Promise<Outcome> {
    const started = performance.now();
    const timeout = action.kind === 'goto' ? 30000 : action.kind === 'twist' ? 4000 : 9000;
    return new Promise<Outcome>((resolve) => {
      const iv = window.setInterval(() => {
        const s = this.state;
        const elapsed = performance.now() - started;

        if (s.estopLatched && action.kind !== 'estop') {
          window.clearInterval(iv);
          resolve({ ok: false, detail: 'E-STOP latched on the robot' });
          return;
        }
        let settled = false;
        switch (action.kind) {
          case 'goto':
            settled = Math.hypot(action.x - s.pose.x, action.y - s.pose.y) < 0.18;
            break;
          case 'joint': {
            const j = s.joints.find((x) => x.key === action.key);
            settled = j ? Math.abs(wrap180(j.pos - action.target)) < 1.6 : true;
            break;
          }
          case 'pose': {
            const preset = POSES[action.name];
            settled = preset
              ? s.joints.every((j) => {
                  const want = preset[j.key];
                  return want === undefined || Math.abs(wrap180(j.pos - want)) < 2.5;
                })
              : true;
            break;
          }
          case 'twist':
            settled = elapsed > 1200;
            break;
          case 'grip': {
            const g = s.joints.find((x) => x.key === 'gripper');
            settled = g ? Math.abs(g.pos - (action.close ? 4 : 90)) < 8 : true;
            break;
          }
          case 'scan':
            settled = elapsed > 2600;
            break;
          case 'stop':
            settled = Math.abs(s.twist.v) < 0.05 && Math.abs(s.twist.w) < 0.05;
            break;
          default:
            settled = true;
        }
        if (settled || elapsed > timeout) {
          window.clearInterval(iv);
          if (action.kind === 'twist' && settled) this.bridge?.publish({ kind: 'stop' });
          resolve(
            settled
              ? { ok: true, detail: `${action.kind} confirmed in ${(elapsed / 1000).toFixed(1)} s` }
              : { ok: false, detail: `${action.kind} timed out after ${(elapsed / 1000).toFixed(1)} s — no state convergence` },
          );
        }
      }, 120);
      this.bridgeMotion = window.setTimeout(() => window.clearInterval(iv), timeout + 2000) as unknown as number;
    }).finally(() => window.clearTimeout(this.bridgeMotion));
  }

  async stop() {
    this.bridge?.publish({ kind: 'stop' });
    this.sim.stopDrive();
    this.sim.abortAll('operator stop');
    return { ok: true, detail: 'held' } as Outcome;
  }

  async estop(engage: boolean) {
    this.bridge?.publish({ kind: 'estop', engage });
    engage ? this.sim.eStop() : this.sim.resetEStop();
    return { ok: true, detail: engage ? 'latched' : 'reset' } as Outcome;
  }

  async setMode(mode: RobotMode) {
    this.bridge?.publish({ kind: 'mode', mode });
    this.sim.setMode(mode);
    return { ok: true, detail: mode } as Outcome;
  }

  /** Manual teleop from the D-pad: clamped, rate-limited, and suppressed under E-stop. */
  teleop(v: number, w: number) {
    const g = guardTwist(this.state, clamp(v, -1, 1) * LIMITS.maxLinear * 0.6, clamp(w, -1, 1) * LIMITS.maxAngular * 0.6);
    const out = g.ok ? { v: g.v, w: g.w } : { v: 0, w: 0 };
    if (this.remote) this.bridge?.publish({ kind: 'twist', ...out });
    else this.sim.state.twist = out;
    return out;
  }

  /** Direct slider authority — still guarded, still echoed to the link. */
  nudge(key: string, value: number) {
    const joint = this.state.joints.find((j) => j.key === key);
    if (!joint) return false;
    if (this.state.estopLatched) return false;
    const target = joint.unit === 'mm' ? clamp(value, joint.min, joint.max) : wrap180(value);
    joint.target = this.state.mode === 'safe' ? clamp(target, joint.pos - 20, joint.pos + 20) : target;
    if (this.remote) this.bridge?.publish({ kind: 'joint', key, target: joint.target });
    return true;
  }
}
