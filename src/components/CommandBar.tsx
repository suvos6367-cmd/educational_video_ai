import { useState } from 'react';
import type { useSpeech } from '../hooks/useSpeech';
import { useStore } from '../state/store';

export function CommandBar({ speech, submit: send }: { speech: ReturnType<typeof useSpeech>; submit: (t: string) => void }) {
  const [text, setText] = useState('');
  const listening = useStore((s) => s.listening);
  const speaking = useStore((s) => s.speaking);
  const micReady = useStore((s) => s.micReady);
  const interim = useStore((s) => s.interim);

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const value = text.trim();
    if (!value) return;
    send(value);
    setText('');
  };

  return (
    <form className="command" onSubmit={submit}>
      <button
        type="button"
        className={`mic ${listening ? 'hot' : ''}`}
        title={micReady === false ? 'Speech recognition unavailable in this browser — type instead' : 'Push to talk (Space)'}
        onClick={() => speech.toggleMic()}
        aria-label="Toggle microphone"
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
          <path
            d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z"
            fill="currentColor"
            opacity={listening ? 1 : 0.75}
          />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>

      <div className="field">
        <input
          id="jarvis-input"
          autoComplete="off"
          spellCheck={false}
          placeholder={listening ? 'Listening — speak your command…' : 'Speak or type a command…   (try: status report)'}
          value={listening && interim ? interim : text}
          onChange={(e) => setText(e.target.value)}
        />
        <span className="field-hint">
          {speaking ? 'voice out ▮▮▯▯' : listening ? 'capture ▰▰▰▰' : 'Ctrl/⌘ K focus · Space talk · Ctrl/⌘ E stop'}
        </span>
      </div>

      {speaking && (
        <button type="button" className="ghost-btn" onClick={() => speech.speakStop()} title="Interrupt voice output (Esc)">
          ■ HUSH
        </button>
      )}

      <button type="submit" className="send-btn" disabled={!text.trim()}>
        SEND
      </button>
    </form>
  );
}
