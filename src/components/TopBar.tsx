import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import type { useSpeech } from '../hooks/useSpeech';
import { Chip } from './Chip';

export function TopBar({ speech }: { speech: ReturnType<typeof useSpeech> }) {
  const tick = useStore((s) => s.tick);
  const robot = useStore((s) => s.robot)();
  const bridge = useStore((s) => s.bridge);
  const speaking = useStore((s) => s.speaking);
  const listening = useStore((s) => s.listening);
  const [clock, setClock] = useState('');

  useEffect(() => {
    const iv = setInterval(() => setClock(new Date().toLocaleTimeString([], { hour12: false })), 1000);
    setClock(new Date().toLocaleTimeString([], { hour12: false }));
    return () => clearInterval(iv);
  }, []);

  const battery = robot?.battery ?? 0;
  const up = robot?.uptimeS ?? 0;
  const upLabel = `${Math.floor(up / 3600)}:${String(Math.floor((up % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(up % 60)).padStart(2, '0')}`;
  void tick;

  return (
    <header className="topbar">
      <div className="brand">
        <span className={`pulse-dot ${speaking ? 'on' : ''}`} />
        <div>
          <h1 className="wordmark">
            J.A.R.V.I.S<span className="dot">.</span>
          </h1>
          <p className="sub">robotics agi assistant · {robot?.name ?? 'ATLAS-7'}</p>
        </div>
      </div>

      <div className="chips">
        <Chip
          label="mode"
          value={robot?.mode.toUpperCase() ?? '—'}
          tone={robot?.estopLatched ? 'danger' : robot?.mode === 'safe' ? 'warn' : 'ok'}
        />
        <Chip
          label="link"
          value={bridge === 'live' ? 'ROSBRIDGE' : bridge === 'connecting' ? 'PAIRING' : 'SIM CORE'}
          tone={bridge === 'live' ? 'ok' : bridge === 'connecting' ? 'warn' : 'idle'}
        />
        <Chip label="battery" value={`${battery.toFixed(0)}%`} tone={battery <= 15 ? 'danger' : battery <= 30 ? 'warn' : 'ok'} bar={battery / 100} />
        <Chip label="latency" value={`${(robot?.latencyMs ?? 0).toFixed(1)} ms`} tone={(robot?.latencyMs ?? 0) > 60 ? 'warn' : 'idle'} />
        <Chip label="axes" value={`${robot?.joints.filter((j) => Math.abs(j.target - j.pos) > 1).length ?? 0}/6 live`} tone="idle" />
        <Chip label="faults" value={robot?.faults.length ? robot.faults.join(' · ') : 'none'} tone={robot?.faults.length ? 'warn' : 'ok'} />
        <Chip label="uptime" value={upLabel} tone="idle" />
      </div>

      <div className="topbar-right">
        <span className={`voice-flag ${listening ? 'listen' : ''} ${speaking ? 'speak' : ''}`}>
          {listening ? '◉ LISTENING' : speaking ? '▶ VOICE OUT' : '○ STANDBY'}
        </span>
        <span className="clock">{clock}</span>
        <button className="icon-btn" title="Settings (api key, voice, link)" onClick={() => useStore.getState().set('settingsOpen', true)}>
          ⚙
        </button>
        <span className="mic-note">{speech.supported ? 'WEB SPEECH OK' : 'NO ASR — TEXT MODE'}</span>
      </div>
    </header>
  );
}
