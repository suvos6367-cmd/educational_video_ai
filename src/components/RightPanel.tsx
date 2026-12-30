import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { memory } from '../core/memory';
import { LIMITS } from '../robot/model';
import { ChatLine } from './ChatLine';

type Tab = 'telemetry' | 'mission' | 'memory' | 'log';

export function RightPanel() {
  const tab = useStore((s) => s.panel);
  const set = useStore((s) => s.set);
  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'telemetry', label: 'TELEMETRY' } as const,
    { id: 'mission', label: 'MISSION' },
    { id: 'memory', label: 'MEMORY' },
    { id: 'log', label: 'CONSOLE' },
  ];
  return (
    <section className="panel panel-right">
      <nav className="tabs">
        {tabs.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => set('panel', t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      <div className="tab-body">
        {tab === 'telemetry' && <Telemetry />}
        {tab === 'mission' && <Mission />}
        {tab === 'memory' && <Memory />}
        {tab === 'log' && <Console />}
      </div>
    </section>
  );
}

/* ------------------------------- telemetry ------------------------------- */

function useHistory(value: number, n = 60) {
  const buf = useRef<number[]>([]);
  useEffect(() => {
    buf.current.push(value);
    if (buf.current.length > n) buf.current.shift();
  }, [value, n]);
  return buf.current;
}

function Spark({ data, color }: { data: number[]; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth;
    const h = c.clientHeight;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(120, 200, 210, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();
    if (data.length < 2) return;
    ctx.beginPath();
    data.forEach((v, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - (Math.max(0, Math.min(100, v)) / 100) * h;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fillStyle = color.replace('rgb', 'rgba').replace(')', ', 0.14)');
    ctx.fill();
  }, [data, color]);
  return <canvas ref={ref} className="spark" />;
}

function Gauge({ label, value, unit, pct, tone = 'ok' }: { label: string; value: string; unit?: string; pct: number; tone?: 'ok' | 'warn' | 'danger' }) {
  return (
    <div className={`gauge gauge-${tone}`}>
      <div className="gauge-top">
        <span>{label}</span>
        <b>
          {value}
          <i>{unit}</i>
        </b>
      </div>
      <div className="gauge-bar">
        <span style={{ width: `${Math.max(0, Math.min(1, pct)) * 100}%` }} />
      </div>
    </div>
  );
}

function Telemetry() {
  const tick = useStore((s) => s.tick);
  const robot = useStore((s) => s.robot)();
  const batteryHist = useHistory(robot?.battery ?? 0, 70);
  const cpuHist = useHistory(robot?.cpu ?? 0, 70);
  void tick;
  if (!robot) return null;

  const temps = robot.joints.map((j) => j.temp);
  const hottest = Math.max(...temps);

  return (
    <div className="tele">
      <Gauge label="BATTERY" value={robot.battery.toFixed(1)} unit="%" pct={robot.battery / 100} tone={robot.battery <= 15 ? 'danger' : robot.battery <= 30 ? 'warn' : 'ok'} />
      <Gauge label="POWER DRAW" value={robot.powerDraw.toFixed(0)} unit="W" pct={robot.powerDraw / 260} tone={robot.powerDraw > 200 ? 'warn' : 'ok'} />
      <Gauge label="COMPUTE" value={robot.cpu.toFixed(0)} unit="%" pct={robot.cpu / 100} tone={robot.cpu > 80 ? 'warn' : 'ok'} />
      <Gauge label="MEMORY" value={robot.memory.toFixed(0)} unit="%" pct={robot.memory / 100} tone="ok" />
      <Gauge label="AXIS THERMAL" value={`${hottest.toFixed(0)}/${LIMITS.jointTempTrip}`} unit="°C" pct={hottest / LIMITS.jointTempTrip} tone={hottest >= LIMITS.jointTempWarn ? 'danger' : 'ok'} />
      <Gauge label="BASE SPEED" value={Math.abs(robot.twist.v).toFixed(2)} unit="m/s" pct={Math.abs(robot.twist.v) / LIMITS.maxLinear} tone={Math.abs(robot.twist.v) > 0.9 ? 'warn' : 'ok'} />

      <div className="sparks">
        <div>
          <Spark data={batteryHist} color="rgb(120, 240, 200)" />
          <span>battery 70 s</span>
        </div>
        <div>
          <Spark data={cpuHist} color="rgb(120, 210, 245)" />
          <span>cpu 70 s</span>
        </div>
      </div>

      <table className="jtable">
        <thead>
          <tr>
            <th>AXIS</th>
            <th>POS</th>
            <th>TGT</th>
            <th>°C</th>
          </tr>
        </thead>
        <tbody>
          {robot.joints.map((j) => (
            <tr key={j.key} className={j.temp >= LIMITS.jointTempWarn ? 'hot' : ''}>
              <td>{j.label}</td>
              <td>
                {j.pos.toFixed(1)}
                {j.unit === 'mm' ? 'mm' : '°'}
              </td>
              <td className="dim">
                {j.target.toFixed(1)}
                {j.unit === 'mm' ? 'mm' : '°'}
              </td>
              <td>{j.temp.toFixed(0)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="kv">
        <span>pose</span>
        <b>
          x {robot.pose.x.toFixed(2)} · y {robot.pose.y.toFixed(2)} · {((robot.pose.theta * 180) / Math.PI).toFixed(0)}°
        </b>
        <span>bus</span>
        <b>
          {robot.busRate.toFixed(0)} Hz · {robot.latencyMs.toFixed(1)} ms
        </b>
        <span>payload</span>
        <b>
          {robot.payload.toFixed(1)} / {LIMITS.maxPayload} kg {robot.holding ? `· ${robot.holding}` : ''}
        </b>
        <span>geofence</span>
        <b>{LIMITS.geofence.toFixed(1)} m datum</b>
        <span>poses</span>
        <b>6 presets · home wave grasp stow inspect handshake</b>
      </div>
    </div>
  );
}

/* -------------------------------- mission -------------------------------- */

function Mission() {
  const plan = useStore((s) => s.plan);
  const now = useStore((s) => s.tick);
  void now;
  if (!plan) {
    return (
      <div className="empty">
        <p>No mission loaded.</p>
        <p className="dim">
          Try <q>run the patrol routine</q>, <q>morning protocol</q>, or <q>pick up the crate</q> — the planner compiles them into an abortable step list.
        </p>
      </div>
    );
  }
  const started = plan.steps.find((s) => s.status === 'running')?.startedAt;
  return (
    <div className="mission">
      <div className="mission-head">
        <div>
          <b>{plan.objective}</b>
          <span className={`plan-status ps-${plan.status}`}>{plan.status}</span>
        </div>
        <button className="mini danger" onClick={() => useStore.getState().abortPlan('operator abort')} disabled={plan.status !== 'running'}>
          ABORT
        </button>
      </div>
      <ol className="steps">
        {plan.steps.map((s, i) => {
          const elapsed = s.status === 'running' && started ? (Date.now() - started) / 1000 : 0;
          return (
            <li key={s.id} className={`step st-${s.status}`}>
              <span className="idx">{String(i + 1).padStart(2, '0')}</span>
              <div>
                <b>{s.label}</b>
                <em>{s.detail}</em>
                {s.status === 'running' && <span className="runbar"><span style={{ width: `${Math.min(100, (elapsed / 6) * 100)}%` }} /></span>}
                {s.endedAt && <span className="dur">{(((s.endedAt ?? 0) - (s.startedAt ?? 0)) / 1000).toFixed(1)} s</span>}
              </div>
              <span className="st-icon">{s.status === 'done' ? '✓' : s.status === 'failed' ? '✕' : s.status === 'running' ? '▶' : s.status === 'aborted' ? '⊘' : '·'}</span>
            </li>
          );
        })}
      </ol>
      <div className="history">
        <h4>MISSION HISTORY</h4>
        {memory.missions().slice(-5).reverse().map((m) => (
          <div key={m.id} className="hrow">
            <span>{m.objective}</span>
            <em>{m.status} · {(m.durationMs / 1000).toFixed(0)}s · {m.steps} steps</em>
          </div>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------- memory --------------------------------- */

function Memory() {
  const tick = useStore((s) => s.tick);
  const [facts, setFacts] = useState(memory.facts());
  const [draft, setDraft] = useState('');
  useEffect(() => setFacts(memory.facts()), [tick]);

  const add = () => {
    if (!draft.trim()) return;
    memory.remember(draft.trim());
    setFacts(memory.facts());
    setDraft('');
  };

  return (
    <div className="memory">
      <div className="add-row">
        <input value={draft} placeholder="add an operator note…" onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="mini" onClick={add}>
          STORE
        </button>
      </div>
      <p className="dim small">Notes are injected into the model context when a connector is enabled, and quoted back by “what do you remember”.</p>
      <ul className="facts">
        {facts.length === 0 && <li className="dim">Nothing stored yet.</li>}
        {facts
          .slice()
          .reverse()
          .map((f, i) => (
            <li key={f.id}>
              <span className="fnum">{facts.length - i}</span>
              <span className="ftext">{f.text}</span>
              <button
                className="fdel"
                onClick={() => {
                  memory.forget(f.text);
                  setFacts(memory.facts());
                }}
              >
                ✕
              </button>
            </li>
          ))}
      </ul>
      <div className="usage">
        <h4>SKILL USAGE</h4>
        {Object.entries(memory.usage())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8)
          .map(([k, v]) => (
            <div key={k} className="urow">
              <span>{k}</span>
              <span className="ubar">
                <span style={{ width: `${Math.min(100, v * 12)}%` }} />
              </span>
              <b>{v}</b>
            </div>
          ))}
      </div>
    </div>
  );
}

/* -------------------------------- console -------------------------------- */

function Console() {
  const logs = useStore((s) => s.logs);
  const msgs = useStore((s) => s.messages);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = boxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs, msgs]);

  const exportLog = () => {
    const payload = {
      exported: new Date().toISOString(),
      robot: useStore.getState().robot(),
      messages: msgs.map(({ id, ...m }) => ({ ...m, id })),
      logs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `jarvis-session-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="console" ref={boxRef}>
      {logs.length === 0 && <p className="dim">No bus traffic yet.</p>}
      {logs.map((l) => (
        <div key={l.id} className={`line lvl-${l.level}`}>
          <span className="t">{new Date(l.ts).toLocaleTimeString([], { hour12: false })}</span>
          <span className="lv">{l.level.toUpperCase().slice(0, 4)}</span>
          <span className="tx">{l.text}</span>
        </div>
      ))}
      <div className="console-foot">
        <button className="mini" onClick={exportLog}>
          EXPORT SESSION
        </button>
        <button className="mini" onClick={() => useStore.getState().clearMessages()}>
          CLEAR CHANNEL
        </button>
      </div>
      {msgs.length > 0 && (
        <div className="recent">
          <h4>LAST EXCHANGES</h4>
          {msgs.slice(-3).map((m) => (
            <ChatLine key={m.id} m={m} compact />
          ))}
        </div>
      )}
    </div>
  );
}
