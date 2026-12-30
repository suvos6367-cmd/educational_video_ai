/* localStorage-backed persistence: operator notes, preferences, transcripts,
 * mission history and skill usage counters (used for the suggestion ranking). */

export interface Fact {
  id: string;
  text: string;
  ts: number;
}

export interface MissionRecord {
  id: string;
  objective: string;
  status: 'done' | 'aborted' | 'failed';
  startedAt: number;
  durationMs: number;
  steps: number;
}

export interface Prefs {
  voiceURI: string | null;
  rate: number;
  pitch: number;
  volume: number;
  wakeWord: boolean;
  accent: 'cyan' | 'amber' | 'violet';
  llm: { baseUrl: string; apiKey: string; model: string; enabled: boolean };
  bridgeUrl: string;
  autoSpeak: boolean;
}

const KEY = 'jarvis.console.v1';

const DEFAULT_PREFS: Prefs = {
  voiceURI: null,
  rate: 1.02,
  pitch: 0.85,
  volume: 1,
  wakeWord: true,
  accent: 'cyan',
  llm: { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini', enabled: false },
  bridgeUrl: '',
  autoSpeak: true,
};

interface Persisted {
  facts: Fact[];
  prefs: Prefs;
  transcript: Array<{ ts: number; role: string; text: string }>;
  missions: MissionRecord[];
  usage: Record<string, number>;
}

function load(): Persisted {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) throw new Error('empty');
    const parsed = JSON.parse(raw) as Partial<Persisted>;
    return {
      facts: parsed.facts ?? [],
      prefs: { ...DEFAULT_PREFS, ...parsed.prefs, llm: { ...DEFAULT_PREFS.llm, ...parsed.prefs?.llm } },
      transcript: parsed.transcript ?? [],
      missions: parsed.missions ?? [],
      usage: parsed.usage ?? {},
    };
  } catch {
    return { facts: [], prefs: DEFAULT_PREFS, transcript: [], missions: [], usage: {} };
  }
}

class Memory {
  private data: Persisted = load();
  private dirty = false;

  private schedule() {
    if (this.dirty) return;
    this.dirty = true;
    // Coalesce writes; the transcript grows fast during a long session.
    setTimeout(() => {
      this.dirty = false;
      try {
        localStorage.setItem(KEY, JSON.stringify(this.data));
      } catch {
        /* quota — keep running in-memory */
      }
    }, 400);
  }

  prefs(): Prefs {
    return this.data.prefs;
  }

  setPrefs(patch: Partial<Prefs>) {
    this.data.prefs = { ...this.data.prefs, ...patch };
    this.schedule();
  }

  setLLM(patch: Partial<Prefs['llm']>) {
    this.data.prefs.llm = { ...this.data.prefs.llm, ...patch };
    this.schedule();
  }

  facts(): Fact[] {
    return this.data.facts;
  }

  remember(text: string): Fact {
    const fact = { id: `f${Date.now().toString(36)}`, text, ts: Date.now() };
    this.data.facts = [...this.data.facts.slice(-99), fact];
    this.schedule();
    return fact;
  }

  forget(query: string): number {
    const before = this.data.facts.length;
    if (/everything|^all/.test(query.toLowerCase())) this.data.facts = [];
    else {
      const q = query.toLowerCase();
      this.data.facts = this.data.facts.filter((f) => !f.text.toLowerCase().includes(q));
    }
    this.schedule();
    return before - this.data.facts.length;
  }

  recall(query: string, limit = 3): Fact[] {
    const q = query.toLowerCase();
    return this.data.facts
      .map((f) => ({
        f,
        s: f.text.toLowerCase().split(/\W+/).filter((w) => w.length > 2 && q.includes(w)).length,
      }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.f.ts - a.f.ts)
      .slice(0, limit)
      .map((x) => x.f);
  }

  pushTranscript(entry: { ts: number; role: string; text: string }) {
    this.data.transcript = [...this.data.transcript.slice(-180), entry];
    this.schedule();
  }

  transcript() {
    return this.data.transcript;
  }

  clearTranscript() {
    this.data.transcript = [];
    this.schedule();
  }

  recordMission(m: MissionRecord) {
    this.data.missions = [...this.data.missions.slice(-40), m];
    this.schedule();
  }

  missions() {
    return this.data.missions;
  }

  bumpUsage(intent: string) {
    this.data.usage[intent] = (this.data.usage[intent] ?? 0) + 1;
    this.schedule();
  }

  usage() {
    return this.data.usage;
  }

  wipe() {
    localStorage.removeItem(KEY);
    this.data = load();
  }
}

export const memory = new Memory();
