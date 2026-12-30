import { useCanvas } from '../hooks/useCanvas';
import { useStore } from '../state/store';
import { LIMITS } from '../robot/model';

const KIND_COLOR: Record<string, string> = {
  crate: 'rgba(120, 220, 235, 0.9)',
  pillar: 'rgba(150, 170, 200, 0.9)',
  human: 'rgba(255, 180, 90, 0.95)',
  dock: 'rgba(120, 250, 190, 0.95)',
  debris: 'rgba(200, 200, 210, 0.7)',
};

/** Top-down world: lidar returns, mapped objects, odometry trail, geofence. */
export function LidarRadar() {
  const ref = useCanvas((ctx, w, h, t) => {
    const robot = useStore.getState().robot();
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * 0.46;
    const worldR = LIMITS.geofence + 0.8;
    const scale = R / worldR;
    if (!robot) return;

    const X = (x: number) => cx + x * scale;
    const Y = (y: number) => cy - y * scale;

    // floor grid
    ctx.strokeStyle = 'rgba(90, 190, 200, 0.08)';
    ctx.lineWidth = 1;
    for (let g = -4; g <= 4; g++) {
      ctx.beginPath();
      ctx.moveTo(X(g), Y(-worldR));
      ctx.lineTo(X(g), Y(worldR));
      ctx.moveTo(X(-worldR), Y(g));
      ctx.lineTo(X(worldR), Y(g));
      ctx.stroke();
    }

    // range rings
    for (let r = 1; r <= 4; r++) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * scale, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(90, 200, 210, 0.14)';
      ctx.stroke();
      ctx.fillStyle = 'rgba(120, 200, 210, 0.4)';
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText(`${r}m`, cx + 3, cy - r * scale + 10);
    }

    // geofence
    ctx.beginPath();
    ctx.arc(cx, cy, LIMITS.geofence * scale, 0, Math.PI * 2);
    ctx.setLineDash([5, 6]);
    ctx.strokeStyle = 'rgba(255, 170, 90, 0.4)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);

    // lidar fan
    const n = robot.lidar.length;
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * Math.PI * 2;
      const d = Math.min(6, robot.lidar[i]);
      const near = d < 0.8;
      ctx.beginPath();
      ctx.moveTo(X(robot.pose.x), Y(robot.pose.y));
      const px = X(robot.pose.x + Math.cos(a) * d);
      const py = Y(robot.pose.y + Math.sin(a) * d);
      ctx.lineTo(px, py);
      ctx.strokeStyle = near ? 'rgba(255, 90, 110, 0.42)' : 'rgba(90, 235, 220, 0.13)';
      ctx.lineWidth = near ? 1.3 : 0.7;
      ctx.stroke();
      if (i % 3 === 0) {
        ctx.beginPath();
        ctx.arc(px, py, 1.4, 0, Math.PI * 2);
        ctx.fillStyle = near ? 'rgba(255, 120, 140, 0.9)' : 'rgba(140, 245, 230, 0.55)';
        ctx.fill();
      }
    }

    // sweep
    const sweep = (robot.sweep * Math.PI) / 180;
    const grad = ctx.createLinearGradient(X(robot.pose.x), Y(robot.pose.y), X(robot.pose.x + Math.cos(sweep) * 4), Y(robot.pose.y + Math.sin(sweep) * 4));
    grad.addColorStop(0, 'rgba(140, 250, 235, 0.55)');
    grad.addColorStop(1, 'rgba(140, 250, 235, 0)');
    ctx.beginPath();
    ctx.moveTo(X(robot.pose.x), Y(robot.pose.y));
    ctx.lineTo(X(robot.pose.x + Math.cos(sweep) * 4.6), Y(robot.pose.y + Math.sin(sweep) * 4.6));
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2;
    ctx.stroke();

    // odometry trail
    ctx.beginPath();
    robot.odomTrail.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Y(p.y)) : ctx.moveTo(X(p.x), Y(p.y))));
    ctx.strokeStyle = 'rgba(120, 220, 235, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // obstacles
    for (const o of robot.obstacles) {
      ctx.beginPath();
      ctx.arc(X(o.x), Y(o.y), Math.max(3, o.r * scale), 0, Math.PI * 2);
      ctx.fillStyle = KIND_COLOR[o.kind] ?? 'rgba(180,180,190,.6)';
      ctx.globalAlpha = 0.18;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = KIND_COLOR[o.kind] ?? 'rgba(180,180,190,.6)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = 'rgba(190, 235, 240, 0.65)';
      ctx.font = '8px ui-monospace, monospace';
      ctx.fillText(o.id, X(o.x) + o.r * scale + 3, Y(o.y) - 2);
    }

    // robot body
    const px = X(robot.pose.x);
    const py = Y(robot.pose.y);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-robot.pose.theta);
    ctx.beginPath();
    ctx.moveTo(11, 0);
    ctx.lineTo(-7, 7);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-7, -7);
    ctx.closePath();
    ctx.fillStyle = robot.estopLatched ? 'rgba(255,80,100,0.95)' : 'rgba(190, 255, 250, 0.95)';
    ctx.shadowColor = 'rgba(120, 240, 230, 0.9)';
    ctx.shadowBlur = 12;
    ctx.fill();
    ctx.restore();

    // heading readout
    ctx.fillStyle = 'rgba(150, 225, 230, 0.7)';
    ctx.font = '10px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`x ${robot.pose.x.toFixed(2)}  y ${robot.pose.y.toFixed(2)}  hdg ${((robot.pose.theta * 180) / Math.PI).toFixed(0)}°`, 8, h - 8);
    ctx.textAlign = 'right';
    ctx.fillText(`${n} rays`, w - 8, h - 8);
    ctx.textAlign = 'left';
    void t;
  }, 30);

  return <canvas ref={ref} className="canvas radar" />;
}
