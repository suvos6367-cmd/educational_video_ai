import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';

export interface DeckActions {
  estop: () => void;
  reset: () => void;
  teleop: (v: number, w: number) => { v: number; w: number };
  quick: (t: string) => void;
}

const QUICKS = [
  'status report',
  'self-test',
  'wave at the operator',
  'scan the room',
  'navigate to the dock',
  'pick up the crate',
  'patrol routine',
  'explain inverse kinematics',
];

const DIRS: Array<{ k: string; v: number; w: number; glyph: string; label: string }> = [
  { k: 'fwd', v: 1, w: 0, glyph: '▲', label: 'forward' },
  { k: 'back', v: -1, w: 0, glyph: '▼', label: 'reverse' },
  { k: 'left', v: 0, w: 1, glyph: '◀', label: 'spin left' },
  { k: 'right', v: 0, w: -1, glyph: '▶', label: 'spin right' },
];

export function ControlDeck({ deck }: { deck: DeckActions }) {
  const robot = useStore((s) => s.robot)();
  const tick = useStore((s) => s.tick);
  const scale = useRef(0.7);
  const [speed, setSpeed] = useState(70);
  const held = useRef<Set<string>>(new Set());
  const [latched, setLatched] = useState(false);
  scale.current = speed / 100;
  void tick;

  const apply = () => {
    let v = 0;
    let w = 0;
    held.current.forEach((k) => {
      const d = DIRS.find((x) => x.k === k);
      if (!d) return;
      v += d.v;
      w += d.w;
    });
    deck.teleop(v * scale.current, w * scale.current);
  };

  // release on pointer-up anywhere, plus a watchdog so a lost event cannot leave the base rolling
  useEffect(() => {
    const up = () => {
      if (held.current.size) {
        held.current.clear();
        deck.teleop(0, 0);
      }
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
    const iv = setInterval(() => {
      if (held.current.size && navigator.userAgent.includes('Preview')) apply();
    }, 400);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
      clearInterval(iv);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => setLatched(Boolean(robot?.estopLatched)), [robot?.estopLatched, tick]);

  return (
    <footer className="deck">
      <div className="deck-block">
        <span className="deck-title">TELEOP</span>
        <div className="dpad">
          {DIRS.map((d) => (
            <button
              key={d.k}
              className={`pad pad-${d.k}`}
              title={d.label}
              disabled={latched}
              onPointerDown={() => {
                held.current.add(d.k);
                apply();
              }}
              onPointerUp={() => {
                held.current.delete(d.k);
                apply();
              }}
              onPointerLeave={() => {
                if (held.current.delete(d.k)) apply();
              }}
            >
              {d.glyph}
            </button>
          ))}
        </div>
        <div className="speed">
          <input type="range" min={10} max={100} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
          <span>{speed}%</span>
        </div>
      </div>

      <div className="deck-block grow">
        <span className="deck-title">QUICK COMMANDS</span>
        <div className="quicks">
          {QUICKS.map((q) => (
            <button key={q} className="pill" onClick={() => deck.quick(q)} disabled={latched}>
              {q}
            </button>
          ))}
        </div>
        <div className="modes">
          <span className="deck-title">MODE</span>
          {(['auto', 'safe', 'teleop'] as const).map((m) => (
            <button key={m} className={`mode-btn ${robot?.mode === m ? 'on' : ''}`} onClick={() => deck.quick(`switch to ${m} mode`)}>
              {m}
            </button>
          ))}
        </div>
      </div>

      <div className="deck-block estop-block">
        <button className={`estop ${latched ? 'latched' : ''}`} onClick={latched ? deck.reset : deck.estop} title="Ctrl/⌘ E — latch, Ctrl/⌘ ⇧ E — reset">
          <span>{latched ? 'RESET' : 'E-STOP'}</span>
        </button>
        <em>{latched ? 'latched · axes held' : 'latches on press'}</em>
      </div>
    </footer>
  );
}
