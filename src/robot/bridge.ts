import type { RobotState } from '../core/types';

/**
 * rosbridge-flavoured JSON wire protocol.
 *
 *   client → server  { op: 'subscribe' | 'unsubscribe' | 'advertise' | 'publish' | 'call_service', ... }
 *   server → client  { op: 'status' | 'publish' | 'service_response', ... }
 *
 * Any real rosbridge_suite endpoint speaks this shape, so pointing the console at
 * a physical robot is a URL change — no code change in the assistant layer.
 */

export type RobotAction =
  | { kind: 'twist'; v: number; w: number }
  | { kind: 'goto'; x: number; y: number }
  | { kind: 'joint'; key: string; target: number }
  | { kind: 'pose'; name: string }
  | { kind: 'mode'; mode: RobotState['mode'] }
  | { kind: 'estop'; engage: boolean }
  | { kind: 'scan'; turns?: number }
  | { kind: 'grip'; close: boolean }
  | { kind: 'stop' };

export type BridgeStatus = 'off' | 'connecting' | 'live' | 'error';

export interface BridgeFrame {
  pose?: RobotState['pose'];
  twist?: RobotState['twist'];
  joints?: Array<{ key: string; pos: number; vel: number; temp: number }>;
  battery?: number;
  cpu?: number;
  mode?: RobotState['mode'];
  lidar?: number[];
  faults?: string[];
  frameRate?: number;
  busRate?: number;
  ts?: number;
}

export interface BridgeHandlers {
  onStatus: (s: BridgeStatus, detail?: string) => void;
  onFrame: (f: BridgeFrame) => void;
  onLog: (level: 'info' | 'warn' | 'error', text: string) => void;
  onFault: (text: string) => void;
}

const TOPICS = {
  state: '/jarvis/state',
  fault: '/jarvis/fault',
  cmd: '/jarvis/action',
};

export class BridgeClient {
  private ws: WebSocket | null = null;
  private timer: number | null = null;
  private backoff = 500;
  private seq = 0;
  /** Generation token: callbacks from a socket the operator already closed are dropped. */
  private epoch = 0;
  status: BridgeStatus = 'off';

  constructor(private handlers: BridgeHandlers) {}

  get socketUrl() {
    const loc = typeof window !== 'undefined' ? window.location : undefined;
    const proto = (loc?.protocol ?? 'http:') === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${loc?.host ?? 'localhost:5173'}/rosbridge`;
  }

  connect(url = this.socketUrl) {
    this.disconnect(false);
    const epoch = ++this.epoch;
    this.setStatus('connecting', url);
    try {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        if (epoch !== this.epoch) {
          try {
            ws.close();
          } catch {
            /* already gone */
          }
          return;
        }
        this.backoff = 500;
        ws.send(JSON.stringify({ op: 'subscribe', topic: TOPICS.state }));
        ws.send(JSON.stringify({ op: 'subscribe', topic: TOPICS.fault }));
        ws.send(JSON.stringify({ op: 'advertise', topic: TOPICS.cmd }));
        this.setStatus('live', url);
        this.handlers.onLog('info', `robot link established · ${url}`);
        this.heartbeat(epoch);
      };
      ws.onmessage = (ev) => {
        if (epoch !== this.epoch) return;
        this.receive(ev.data);
      };
      ws.onerror = () => {
        if (epoch !== this.epoch) return;
        this.setStatus('error', 'link error');
      };
      ws.onclose = () => {
        if (epoch !== this.epoch) return;
        this.stopHeartbeat();
        this.setStatus('off', 'closed');
        this.handlers.onLog('warn', 'robot link closed — retrying in ' + Math.round(this.backoff / 1000) + ' s');
        this.timer = window.setTimeout(() => this.connect(url), this.backoff);
        this.backoff = Math.min(8000, this.backoff * 2);
      };
    } catch (e) {
      this.setStatus('error', String(e));
    }
  }

  private receive(raw: string) {
    let msg: { op?: string; topic?: string; msg?: BridgeFrame | string; result?: { ok?: boolean; detail?: string } };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.op === 'publish' && msg.topic === TOPICS.state && msg.msg) this.handlers.onFrame(msg.msg as BridgeFrame);
    if (msg.op === 'publish' && msg.topic === TOPICS.fault && msg.msg) {
      const text = typeof msg.msg === 'string' ? msg.msg : 'remote fault reported';
      this.handlers.onFault(text);
    }
    if (msg.op === 'service_response' && msg.result && !msg.result.ok) {
      this.handlers.onLog('error', `robot refused: ${msg.result.detail ?? 'unknown reason'}`);
    }
  }

  publish(action: RobotAction) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.seq++;
    this.ws.send(JSON.stringify({ op: 'publish', topic: TOPICS.cmd, msg: action, id: this.seq }));
    return true;
  }

  call(service: string, args: Record<string, unknown> = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.seq++;
    this.ws.send(JSON.stringify({ op: 'call_service', id: this.seq, service, args }));
    return true;
  }

  private heartbeat(epoch: number) {
    this.stopHeartbeat();
    const ping = () => {
      if (epoch !== this.epoch) return;
      if (this.ws?.readyState === WebSocket.OPEN) {
        const t0 = performance.now();
        this.ws.send(JSON.stringify({ op: 'call_service', id: ++this.seq, service: '/jarvis/ping', args: { t0 } }));
      }
    };
    ping();
    this.timer = window.setInterval(ping, 2000);
  }

  private stopHeartbeat() {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  private setStatus(s: BridgeStatus, detail?: string) {
    this.status = s;
    this.handlers.onStatus(s, detail);
  }

  disconnect(manual = true) {
    this.epoch++;
    this.stopHeartbeat();
    if (this.ws) {
      this.ws.onclose = null;
      try {
        this.ws.close();
      } catch {
        /* already gone */
      }
      this.ws = null;
    }
    if (manual) {
      this.setStatus('off', 'disconnected by operator');
      this.handlers.onLog('info', 'robot link disconnected — onboard simulator resumed');
    }
  }
}
