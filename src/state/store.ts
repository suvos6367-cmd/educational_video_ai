import { create } from 'zustand';
import type { Message, MissionPlan, ReplySource, RobotState } from '../core/types';
import { memory, type Prefs } from '../core/memory';
import type { BridgeStatus } from '../robot/bridge';

export interface LogLine {
  id: string;
  ts: number;
  level: 'info' | 'warn' | 'error';
  text: string;
}

export interface Trace {
  intent: string;
  slots?: Record<string, unknown>;
  confidence?: number;
  ts: number;
}

interface JarvisState {
  messages: Message[];
  plan: MissionPlan | null;
  logs: LogLine[];
  tick: number;
  seq: number;
  listening: boolean;
  speaking: boolean;
  interim: string;
  micReady: boolean | null;
  bridge: BridgeStatus;
  linkWanted: boolean;
  bridgeUrl: string;
  lastFrameTs: number;
  settingsOpen: boolean;
  panel: 'telemetry' | 'mission' | 'memory' | 'log';
  ambient: boolean;
  prefs: Prefs;
  nluTrace: Trace | null;

  robot(): RobotState | null;
  attach(robot: () => RobotState): void;
  addMessage(m: Omit<Message, 'id' | 'ts'> & { id?: string; ts?: number }): string;
  patchMessage(id: string, text: string, source?: ReplySource): void;
  clearMessages(): void;
  setPlan(p: MissionPlan | null): void;
  abortPlan(reason: string): void;
  addLog(level: LogLine['level'], text: string): void;
  trace(t: Trace): void;
  bump(): void;
  set<K extends keyof JarvisState>(key: K, value: JarvisState[K]): void;
  setPrefs(p: Partial<Prefs>): void;
  toggleBridge(): void;
  openSettings(): void;
}

let robotGetter: (() => RobotState) | null = null;
let seq = 0;
const uid = (p: string) => `${p}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const useStore = create<JarvisState>((set, get) => ({
  messages: [],
  plan: null,
  logs: [],
  nluTrace: null,
  tick: 0,
  seq: 0,
  listening: false,
  speaking: false,
  interim: '',
  micReady: null,
  bridge: 'off',
  linkWanted: false,
  bridgeUrl: memory.prefs().bridgeUrl || '',
  lastFrameTs: 0,
  settingsOpen: false,
  panel: 'telemetry',
  ambient: true,
  prefs: memory.prefs(),

  robot: () => robotGetter?.() ?? null,
  attach: (r) => {
    robotGetter = r;
  },

  addMessage: (m) => {
    const id = m.id ?? uid('m');
    set((s) => ({ messages: [...s.messages, { ...m, id, ts: m.ts ?? Date.now() }].slice(-120) }));
    memory.pushTranscript({ ts: Date.now(), role: m.role, text: m.text });
    return id;
  },

  patchMessage: (id, text, source) =>
    set((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, text, source: source ?? m.source } : m)) })),

  clearMessages: () => {
    memory.clearTranscript();
    set({ messages: [] });
  },

  setPlan: (plan) => set({ plan }),

  abortPlan: (reason) => {
    const p = get().plan;
    if (!p || p.status !== 'running') return;
    set({
      plan: {
        ...p,
        status: 'aborted',
        steps: p.steps.map((s) => (s.status === 'running' || s.status === 'queued' ? { ...s, status: 'aborted' } : s)),
      },
    });
    get().addLog('warn', `mission aborted — ${reason}`);
  },

  addLog: (level, text) =>
    set((s) => ({ logs: [...s.logs, { id: uid('l'), ts: Date.now(), level, text }].slice(-160) })),

  trace: (t) => set({ nluTrace: { ...t } }),
  bump: () => set((s) => ({ tick: s.tick + 1, seq: s.seq + 1 })),
  set: (key, value) => set({ [key]: value } as Partial<JarvisState>),

  setPrefs: (patch) => {
    memory.setPrefs(patch);
    set({ prefs: memory.prefs() });
  },

  /** Flips the *desired* link state. The displayed status follows the socket,
   * so a frame arriving mid-click can never swallow an operator's intent. */
  toggleBridge: () => {
    const wanted = !get().linkWanted;
    set({ linkWanted: wanted, bridge: wanted ? 'connecting' : 'off' });
  },

  openSettings: () => set({ settingsOpen: true }),
}));

/* Bridge / speech helpers kept as plain actions so non-React code can call them. */
export const actions = {
  setBridge(status: BridgeStatus, url?: string) {
    useStore.setState((s) => ({ bridge: status, bridgeUrl: url ?? s.bridgeUrl, lastFrameTs: status === 'live' ? Date.now() : s.lastFrameTs }));
  },
  setSpeaking(v: boolean) {
    useStore.setState({ speaking: v });
  },
  setListening(v: boolean) {
    useStore.setState({ listening: v });
  },
  setInterim(v: string) {
    useStore.setState({ interim: v });
  },
  setMicReady(v: boolean) {
    useStore.setState({ micReady: v });
  },
};
