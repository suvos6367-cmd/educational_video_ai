import type { Prefs } from './memory';

export interface ChatTurn {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMResult {
  text: string;
  truncated: boolean;
}

type Cfg = Prefs['llm'];

const strip = (s: string) => s.trim();

export function llmReady(cfg: Cfg) {
  return cfg.enabled && cfg.apiKey.trim().length > 0 && /^https?:\/\//.test(cfg.baseUrl);
}

/**
 * OpenAI-compatible /chat/completions with SSE streaming.
 * The key lives only in this browser's localStorage and goes straight to the
 * endpoint the operator configured — nothing is proxied through a server.
 */
export async function chatStream(
  cfg: Cfg,
  messages: ChatTurn[],
  onToken: (delta: string) => void,
  signal?: AbortSignal,
): Promise<LLMResult> {
  const url = cfg.baseUrl.replace(/\/$/, '') + '/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${cfg.apiKey}`,
    },
    signal,
    body: JSON.stringify({
      model: cfg.model,
      messages,
      temperature: 0.45,
      max_tokens: 420,
      stream: true,
    }),
  });

  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new Error(`${res.status} ${res.statusText || ''} ${detail.slice(0, 180)}`.trim());
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  let truncated = false;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split('\n');
    buffer = chunks.pop() ?? '';
    for (const line of chunks) {
      const l = line.trim();
      if (!l.startsWith('data:')) continue;
      const payload = l.slice(5).trim();
      if (payload === '[DONE]') {
        truncated = false;
        continue;
      }
      try {
        const json = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string }; finish_reason?: string }>;
        };
        const delta = json.choices?.[0]?.delta?.content;
        if (delta) {
          full += delta;
          onToken(delta);
        }
        if (json.choices?.[0]?.finish_reason === 'length') truncated = true;
      } catch {
        /* partial frame — ignore */
      }
    }
  }
  return { text: strip(full), truncated };
}

export async function chatOnce(cfg: Cfg, messages: ChatTurn[], signal?: AbortSignal): Promise<string> {
  const url = cfg.baseUrl.replace(/\/$/, '') + '/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
    signal,
    body: JSON.stringify({ model: cfg.model, messages, temperature: 0.3, max_tokens: 600, stream: false }),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return strip(json.choices?.[0]?.message?.content ?? '');
}

/** Ask the model for a step list. Used only when the intent engine cannot plan. */
export async function llmPlan(cfg: Cfg, objective: string, context: string): Promise<string[] | null> {
  try {
    const raw = await chatOnce(cfg, [
      {
        role: 'system',
        content: [
          'You decompose a robotics objective into 3-6 executable steps for a 6-axis arm on a differential-drive base inside a geofenced cell.',
          'Reply ONLY with a JSON array of short imperative strings. No prose, no markdown fences.',
          'Allowed verbs: check status, drive, turn, navigate, approach, scan, pose, move joint, grip, pick, place, dock, wait, report.',
        ].join(' '),
      },
      { role: 'user', content: `CONTEXT\n${context}\n\nOBJECTIVE\n${objective}` },
    ]);
    const json = raw.replace(/```json?/gi, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(json) as unknown;
    if (Array.isArray(parsed) && parsed.every((x) => typeof x === 'string')) return (parsed as string[]).slice(0, 8);
    return null;
  } catch {
    return null;
  }
}

export async function testConnection(cfg: Cfg): Promise<{ ok: boolean; detail: string }> {
  if (!cfg.apiKey.trim()) return { ok: false, detail: 'no API key stored in this browser' };
  try {
    const text = await chatOnce(cfg, [
      { role: 'system', content: 'Reply with exactly: LINK OK' },
      { role: 'user', content: 'ping' },
    ]);
    return { ok: true, detail: text.slice(0, 60) || 'empty response' };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}
