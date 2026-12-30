import { useEffect, useMemo, useRef } from 'react';
import { useStore } from '../state/store';
import { SourceTag } from './Chip';
import { INTENT_EXAMPLES } from '../core/nlu';

export function Conversation({ submit }: { submit: (t: string) => void }) {
  const messages = useStore((s) => s.messages);
  const listening = useStore((s) => s.listening);
  const interim = useStore((s) => s.interim);
  const speaking = useStore((s) => s.speaking);
  const trace = useStore((s) => s.nluTrace);
  const busy = useStore((s) => s.plan?.status === 'running');
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, interim, busy]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
  };

  const suggestions = useMemo(() => INTENT_EXAMPLES.slice(0, 8), []);

  const last = messages[messages.length - 1];

  return (
    <section className="panel panel-talk">
      <header className="panel-head">
        <span className="panel-title">Dialogue channel</span>
        <span className="panel-tag">
          {trace ? `intent · ${trace.intent} · ${(trace.confidence ?? 0).toFixed(2)}` : 'intent · idle'}
        </span>
      </header>

      <div className="talk-scroll" ref={scroller} onScroll={onScroll}>
        {messages.map((m) => (
          <article key={m.id} className={`msg msg-${m.role}`}>
            <div className="msg-meta">
              <span className="who">
                {m.role === 'jarvis' ? 'JARVIS' : m.role === 'user' ? 'OPERATOR' : 'SYSTEM'}
              </span>
              <span className="stamp">{new Date(m.ts).toLocaleTimeString([], { hour12: false })}</span>
              {m.skill && <span className="skill">{m.skill}</span>}
              <SourceTag source={m.source} />
              {m.latencyMs !== undefined && <span className="lat">{m.latencyMs} ms</span>}
            </div>
            <p className={`body ${m.role === 'jarvis' && speaking && last?.id === m.id ? 'speaking' : ''}`}>
              {m.text || <span className="thinking">reasoning…</span>}
            </p>
          </article>
        ))}

        {busy && (
          <div className="exec-line">
            <span className="bar" />
            mission executing — you can interrupt with “stop” or the E-STOP key
          </div>
        )}

        {listening && (
          <div className="interim">
            <span className="wave">
              <i /> <i /> <i /> <i />
            </span>
            {interim || 'listening…'}
          </div>
        )}
      </div>

      <div className="suggest">
        {suggestions.map((s) => (
          <button key={s.say} className="pill" onClick={() => submit(s.say)}>
            {s.say}
          </button>
        ))}
      </div>
    </section>
  );
}
