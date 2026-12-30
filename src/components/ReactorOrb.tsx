import { useCanvas } from '../hooks/useCanvas';
import { useStore } from '../state/store';

/** The core: an arc-reactor that reacts to listening / speaking / motion load. */
export function ReactorOrb() {
  const ref = useCanvas((ctx, w, h, t) => {
    const s = useStore.getState();
    const robot = s.robot();
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * 0.42;
    const load = robot ? Math.min(1, (robot.cpu / 100) * 0.6 + Math.abs(robot.twist.v) * 0.4) : 0;
    const amp = s.speaking ? 1 : s.listening ? 0.72 : 0.22 + load * 0.2;

    ctx.save();
    // outer glow
    const g = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.6);
    g.addColorStop(0, 'rgba(80, 235, 220, 0.20)');
    g.addColorStop(0.6, 'rgba(40, 140, 170, 0.06)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // rotating dashed rings
    for (let i = 0; i < 3; i++) {
      const rr = R * (0.62 + i * 0.17);
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(90, 220, 210, ${0.16 + i * 0.05})`;
      ctx.lineWidth = 1;
      ctx.setLineDash([i === 1 ? 3 : 10, i === 1 ? 12 : 16]);
      ctx.lineDashOffset = t * (i % 2 ? -28 : 34);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // segmented bezel
    const segs = 44;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2 + t * 0.25;
      const on = (Math.sin(a * 4 + t * 2) + 1) / 2;
      const len = R * (0.1 + on * 0.12 * (0.4 + amp));
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * R * 1.06, cy + Math.sin(a) * R * 1.06);
      ctx.lineTo(cx + Math.cos(a) * (R * 1.06 + len), cy + Math.sin(a) * (R * 1.06 + len));
      ctx.strokeStyle = `rgba(120, 240, 230, ${0.1 + on * 0.5 * amp})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // core
    const pulse = 1 + Math.sin(t * (s.speaking ? 9 : 2.4)) * (0.03 + amp * 0.05);
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.5 * pulse);
    core.addColorStop(0, 'rgba(226, 255, 252, 0.95)');
    core.addColorStop(0.35, 'rgba(96, 232, 220, 0.75)');
    core.addColorStop(1, 'rgba(20, 90, 110, 0.12)');
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.5 * pulse, 0, Math.PI * 2);
    ctx.fillStyle = core;
    ctx.fill();

    // waveform bars across the core while voicing
    if (s.speaking || s.listening) {
      ctx.beginPath();
      const n = 46;
      for (let i = 0; i <= n; i++) {
        const x = cx - R * 0.46 + (i / n) * R * 0.92;
        const k = i / n - 0.5;
        const y =
          cy +
          Math.sin(t * 12 + i * 0.9) * R * 0.16 * (1 - Math.abs(k) * 1.6) * (s.speaking ? 1 : 0.6) +
          Math.sin(t * 31 + i * 2.1) * R * 0.05;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(14, 40, 48, 0.85)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // status arc (mission progress)
    const plan = s.plan;
    if (plan && plan.status === 'running') {
      const done = plan.steps.filter((x) => x.status === 'done').length / Math.max(1, plan.steps.length);
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.32, -Math.PI / 2, -Math.PI / 2 + done * Math.PI * 2);
      ctx.strokeStyle = 'rgba(120, 240, 210, 0.8)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // readouts
    ctx.font = '600 10px var(--font-mono, ui-monospace)';
    ctx.fillStyle = 'rgba(150, 220, 225, 0.75)';
    ctx.textAlign = 'center';
    ctx.fillText(
      robot ? `${robot.cpu.toFixed(0)}% CPU · ${robot.powerDraw.toFixed(0)} W · ${robot.frameRate.toFixed(0)} FPS` : '',
      cx,
      cy + R * 1.58,
    );
    ctx.fillStyle = 'rgba(120, 240, 230, 0.95)';
    ctx.font = '700 11px var(--font-display, ui-sans-serif)';
    ctx.fillText(s.speaking ? 'VOICE OUT' : s.listening ? 'CAPTURING' : 'STANDBY', cx, cy + R * 1.42);
    ctx.restore();
  }, 34);

  return <canvas ref={ref} className="canvas orb" />;
}
