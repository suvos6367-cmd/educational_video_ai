import type { RobotController } from '../robot/controller';
import { useCanvas } from '../hooks/useCanvas';
import { useStore } from '../state/store';
import { armForward } from '../robot/model';

/** Side elevation of the arm from live forward kinematics, plus joint sliders. */
export function ArmRig({ ctrl }: { ctrl: RobotController }) {
  const tick = useStore((s) => s.tick);
  const robot = useStore((s) => s.robot)();
  void tick;

  const ref = useCanvas((ctx, w, h) => {
    const s = useStore.getState().robot();
    if (!s) return;
    const reach = 0.82;
    const scale = Math.min(w * 0.42, h * 0.62) / reach;
    const ox = w * 0.22;
    const oy = h * 0.78;

    // floor + reach envelope
    ctx.strokeStyle = 'rgba(90, 190, 200, 0.16)';
    ctx.beginPath();
    ctx.moveTo(0, oy);
    ctx.lineTo(w, oy);
    ctx.stroke();
    ctx.setLineDash([4, 6]);
    ctx.strokeStyle = 'rgba(120, 230, 220, 0.16)';
    ctx.beginPath();
    ctx.arc(ox, oy, (reach + 0.1) * scale, Math.PI, 0);
    ctx.stroke();
    ctx.setLineDash([]);

    const fk = armForward(s.joints);
    const P = (p: { x: number; y: number }) => ({ x: ox + p.x * scale, y: oy - p.y * scale });
    const base = { x: 0, y: 0.06 };
    const j0 = P(base);
    const j1 = P({ x: fk.p1.x + base.x * 0, y: fk.p1.y + base.y });
    const j2 = P({ x: fk.p2.x, y: fk.p2.y + base.y });
    const j3 = P({ x: fk.tip.x, y: fk.tip.y + base.y });

    // mast
    ctx.fillStyle = 'rgba(70, 140, 160, 0.35)';
    ctx.fillRect(ox - 16, oy, 32, 10);
    ctx.beginPath();
    ctx.moveTo(ox - 13, oy);
    ctx.lineTo(ox - 8, j0.y);
    ctx.lineTo(ox + 8, j0.y);
    ctx.lineTo(ox + 13, oy);
    ctx.closePath();
    ctx.fillStyle = 'rgba(90, 180, 200, 0.22)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(130, 235, 235, 0.5)';
    ctx.stroke();

    // links
    const links: Array<[typeof j0, typeof j1, number]> = [
      [j0, j1, 9],
      [j1, j2, 7],
      [j2, j3, 5],
    ];
    links.forEach(([a, b, width], i) => {
      const heat = s.joints[i + 1]?.temp ?? 30;
      const hot = Math.max(0, Math.min(1, (heat - 40) / 38));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(${110 + hot * 145}, ${235 - hot * 90}, ${225 - hot * 90}, 0.55)`;
      ctx.shadowColor = 'rgba(120, 240, 230, 0.5)';
      ctx.shadowBlur = 10;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(215, 255, 250, 0.85)';
      ctx.stroke();
    });

    // joints
    [j0, j1, j2].forEach((p, i) => {
      const j = s.joints[i + 1];
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = j && Math.abs(j.target - j.pos) > 1 ? 'rgba(140, 255, 235, 0.95)' : 'rgba(20, 50, 60, 0.9)';
      ctx.strokeStyle = 'rgba(160, 245, 240, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();
    });

    // gripper
    const ang = (fk.angle * Math.PI) / 180;
    const open = (s.joints.find((j) => j.key === 'gripper')?.pos ?? 60) / 90;
    ctx.save();
    ctx.translate(j3.x, j3.y);
    ctx.rotate(-ang);
    ctx.strokeStyle = 'rgba(200, 250, 245, 0.95)';
    ctx.lineWidth = 3;
    [-1, 1].forEach((dir) => {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(6, dir * (4 + open * 9));
      ctx.lineTo(15, dir * (3 + open * 8));
      ctx.stroke();
    });
    ctx.restore();

    // tip readout
    ctx.fillStyle = 'rgba(150, 225, 230, 0.8)';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(`tip  x ${fk.tip.x.toFixed(2)} m   z ${fk.tip.y.toFixed(2)} m`, 10, 16);
    ctx.fillText(`reach ${(Math.hypot(fk.tip.x, fk.tip.y) * 100).toFixed(0)} cm   payload ${s.payload.toFixed(1)} kg`, 10, 30);
    if (s.holding) {
      ctx.fillStyle = 'rgba(140, 255, 210, 0.9)';
      ctx.fillText(`HOLDING ${s.holding}`, 10, 44);
    }
    if (s.estopLatched) {
      ctx.fillStyle = 'rgba(255, 110, 130, 0.95)';
      ctx.fillText('E-STOP LATCHED', 10, 44);
    }
  }, 34);

  return (
    <div className="arm-wrap">
      <canvas ref={ref} className="canvas arm" />
      <div className="joints">
        {(robot?.joints ?? []).map((j) => (
          <label key={j.key} className={`joint ${Math.abs(j.target - j.pos) > 1 ? 'moving' : ''}`}>
            <span className="jname">{j.label}</span>
            <input
              type="range"
              min={j.min}
              max={j.max}
              step={j.unit === 'mm' ? 1 : 0.5}
              value={Number.isFinite(j.target) ? j.target : 0}
              disabled={robot?.estopLatched}
              onChange={(e) => ctrl.nudge(j.key, parseFloat(e.target.value))}
            />
            <span className="jval">
              {j.pos.toFixed(0)}
              {j.unit === 'mm' ? 'mm' : '°'}
              <em className={j.temp > 62 ? 'hot' : ''}>{j.temp.toFixed(0)}C</em>
            </span>
          </label>
        ))}
      </div>
      <div className="pose-row">
        {['home', 'wave', 'grasp', 'stow', 'inspect', 'handshake'].map((p) => (
          <button key={p} className="mini" onClick={() => void ctrl.run({ kind: 'pose', name: p })}>
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}
