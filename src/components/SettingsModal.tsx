import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { memory, type Prefs } from '../core/memory';
import { testConnection, llmReady } from '../core/llm';
import type { useSpeech } from '../hooks/useSpeech';

export function SettingsModal({ speech }: { speech: ReturnType<typeof useSpeech> }) {
  const prefs = useStore((s) => s.prefs);
  const bridge = useStore((s) => s.bridge);
  const linkWanted = useStore((s) => s.linkWanted);
  const setPrefs = useStore((s) => s.setPrefs);
  const [llm, setLLM] = useState<Prefs['llm']>(prefs.llm);
  const [probe, setProbe] = useState<{ ok: boolean; detail: string } | null>(null);
  const [probing, setProbing] = useState(false);

  useEffect(() => setLLM(prefs.llm), [prefs.llm]);

  const close = () => useStore.getState().set('settingsOpen', false);

  const saveLLM = (patch: Partial<Prefs['llm']>) => {
    const next = { ...llm, ...patch };
    setLLM(next);
    memory.setLLM(patch);
    useStore.setState({ prefs: memory.prefs() });
  };

  return (
    <div className="modal-scrim" onClick={close}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <div>
            <h2>SYSTEM CONFIGURATION</h2>
            <p className="dim">Everything here is stored in this browser only. No telemetry, notes, or keys leave the machine except the model calls you enable.</p>
          </div>
          <button className="icon-btn" onClick={close}>
            ✕
          </button>
        </header>

        <div className="modal-body">
          <section className="group">
            <h3>01 · Reasoning connector</h3>
            <p className="dim small">
              The onboard intent core answers commands, telemetry and 16 knowledge topics without a network. Attaching an OpenAI-compatible endpoint adds open-ended
              Q&A and model-authored mission plans. It never receives actuation authority — every motion still passes the safety envelope.
            </p>
            <label className="row">
              <input type="checkbox" checked={llm.enabled} onChange={(e) => saveLLM({ enabled: e.target.checked })} />
              <span>Enable model connector</span>
              <span className={`state ${llmReady(llm) ? 'on' : ''}`}>{llmReady(llm) ? 'LIVE' : 'OFF — onboard only'}</span>
            </label>
            <label className="field-row">
              <span>Base URL</span>
              <input value={llm.baseUrl} onChange={(e) => saveLLM({ baseUrl: e.target.value })} placeholder="https://api.openai.com/v1" />
            </label>
            <label className="field-row">
              <span>Model</span>
              <input value={llm.model} onChange={(e) => saveLLM({ model: e.target.value })} placeholder="gpt-4o-mini" />
            </label>
            <label className="field-row">
              <span>API key</span>
              <input type="password" value={llm.apiKey} onChange={(e) => saveLLM({ apiKey: e.target.value })} placeholder="sk-…" autoComplete="off" />
            </label>
            <div className="row-end">
              <button
                className="mini"
                disabled={probing || !llm.apiKey}
                onClick={async () => {
                  setProbing(true);
                  setProbe(null);
                  const r = await testConnection(llm);
                  setProbe(r);
                  setProbing(false);
                }}
              >
                {probing ? 'PROBING…' : 'TEST LINK'}
              </button>
              {probe && <span className={probe.ok ? 'good' : 'bad'}>{probe.ok ? `✓ ${probe.detail}` : `✕ ${probe.detail}`}</span>}
            </div>
          </section>

          <section className="group">
            <h3>02 · Voice</h3>
            <p className="dim small">{speech.supported ? 'Web Speech recognition available in this browser.' : 'Speech recognition unsupported here — keyboard and text commands still work fully.'}</p>
            <label className="field-row">
              <span>Output voice</span>
              <select value={prefs.voiceURI ?? ''} onChange={(e) => setPrefs({ voiceURI: e.target.value || null })}>
                <option value="">auto (prefer British male)</option>
                {speech.voices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} · {v.lang}
                  </option>
                ))}
              </select>
            </label>
            <div className="slider-row">
              <label>
                <span>rate {prefs.rate.toFixed(2)}</span>
                <input type="range" min={0.6} max={1.6} step={0.02} value={prefs.rate} onChange={(e) => setPrefs({ rate: Number(e.target.value) })} />
              </label>
              <label>
                <span>pitch {prefs.pitch.toFixed(2)}</span>
                <input type="range" min={0.4} max={1.4} step={0.02} value={prefs.pitch} onChange={(e) => setPrefs({ pitch: Number(e.target.value) })} />
              </label>
              <label>
                <span>volume {prefs.volume.toFixed(2)}</span>
                <input type="range" min={0} max={1} step={0.05} value={prefs.volume} onChange={(e) => setPrefs({ volume: Number(e.target.value) })} />
              </label>
            </div>
            <div className="row-end">
              <button className="mini" onClick={() => speech.speak('Voice check. LiDAR spinning, arms home, and entirely at your service, boss.')}>
                SAY TEST
              </button>
              <span className="dim">active: {speech.currentVoice}</span>
            </div>
            <label className="row">
              <input type="checkbox" checked={prefs.wakeWord} onChange={(e) => speech.setWakeEnabled(e.target.checked)} />
              <span>Wake word “Jarvis” (continuous listener)</span>
            </label>
            <label className="row">
              <input type="checkbox" checked={prefs.autoSpeak} onChange={(e) => setPrefs({ autoSpeak: e.target.checked })} />
              <span>Speak replies aloud</span>
            </label>
          </section>

          <section className="group">
            <h3>03 · Robot link</h3>
            <p className="dim small">
              rosbridge-style JSON over WebSocket: subscribe / advertise / publish / call_service on <code>/jarvis/state</code>, <code>/jarvis/fault</code>,{' '}
              <code>/jarvis/action</code>. Point it at <code>rosbridge_suite</code> on a real robot, or run the bundled mock with <code>npm run bridge</code>.
            </p>
            <label className="field-row">
              <span>Endpoint</span>
              <input value={prefs.bridgeUrl} placeholder="(blank = same-origin /rosbridge)" onChange={(e) => setPrefs({ bridgeUrl: e.target.value })} />
            </label>
            <div className="row-end">
              <span className={`state ${bridge === 'live' ? 'on' : ''}`}>{bridge.toUpperCase()}</span>
              <button className="mini" onClick={() => useStore.getState().toggleBridge()}>
                {linkWanted ? 'DISCONNECT' : 'CONNECT'}
              </button>
            </div>
          </section>

          <section className="group">
            <h3>04 · Interface</h3>
            <div className="accent-row">
              {(['cyan', 'amber', 'violet'] as const).map((a) => (
                <button key={a} className={`swatch sw-${a} ${prefs.accent === a ? 'on' : ''}`} onClick={() => setPrefs({ accent: a })}>
                  {a}
                </button>
              ))}
            </div>
            <label className="row">
              <input
                type="checkbox"
                checked={useStore.getState().ambient}
                onChange={(e) => useStore.setState({ ambient: e.target.checked })}
              />
              <span>Proactive channel (unsolicited safety + status remarks)</span>
            </label>
            <ul className="keys">
              {[
                ['Space', 'push to talk'],
                ['Ctrl / ⌘ K', 'focus command field'],
                ['Ctrl / ⌘ E', 'latch E-STOP'],
                ['Ctrl / ⌘ ⇧ E', 'reset latch'],
                ['Esc', 'hush voice / close'],
                ['s · d · h · w · p · m · r', 'status · diagnostics · home · wave · patrol · memory · resume'],
              ].map(([k, v]) => (
                <li key={k}>
                  <kbd>{k}</kbd>
                  <span>{v}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="group">
            <h3>05 · Session data</h3>
            <p className="dim small">
              {memory.facts().length} notes · {memory.missions().length} missions · {useStore.getState().messages.length} transcript lines · localStorage key{' '}
              <code>jarvis.console.v1</code>
            </p>
            <div className="row-end">
              <button
                className="mini danger"
                onClick={() => {
                  if (confirm('Wipe notes, preferences, transcript and mission history from this browser?')) {
                    memory.wipe();
                    useStore.setState({ prefs: memory.prefs(), messages: [], logs: [], plan: null });
                  }
                }}
              >
                WIPE LOCAL DATA
              </button>
            </div>
            <p className="fine">
              Honest scope: the simulator’s physics, thermal model and safety envelope are real code; the world is synthetic. With the bridge connected, ATLAS-7
              state comes from whatever is answering on the socket. “AGI” here means an agentic shape — perception, memory, planning, actuation, voice — not a
              general intelligence, and the console is designed so a wrong answer can still move nothing.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
