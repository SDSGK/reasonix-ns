import { TAU, rgba, type MotionParticle, type Vec } from "./canvasMath";

export const RECALL_PULSE_DUR = 2.4;
const RECALL_REACH = 820;
const RECALL_PUSH = 96;
export interface RecallPulse { t: number; x: number; y: number; color: string; good: string }

export function recallPush(center: Vec, pos: Vec): Vec {
  const dx = pos.x - center.x, dy = pos.y - center.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1 || dist > RECALL_REACH) return { x: 0, y: 0 };
  const strength = RECALL_PUSH * Math.pow(1 - dist / RECALL_REACH, 1.4);
  return { x: (dx / dist) * strength, y: (dy / dist) * strength };
}

export function recallRing(progress: number, index: number, maxRadius: number): { radius: number; alpha: number } {
  const p = (progress - index * 0.12) / (1 - index * 0.12);
  if (p <= 0 || p >= 1) return { radius: 0, alpha: 0 };
  const ease = 1 - Math.pow(1 - p, 3);
  return { radius: maxRadius * ease, alpha: (1 - p) * (1 - p) * (index === 0 ? 0.9 : 0.55) };
}

export function burstRecallParticles(p: RecallPulse, out: MotionParticle[], max: number) {
  for (let i = 0; i < 96 && out.length < max; i++) {
    const a = (i / 96) * TAU + Math.random() * 0.1, sp = 180 + Math.random() * 420;
    out.push({
      x: p.x + Math.cos(a) * 14, y: p.y + Math.sin(a) * 14,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      age: 0, life: 0.9 + Math.random() * 0.9, size: 1.6 + Math.random() * 3.2,
      color: i % 3 === 0 ? p.good : p.color, spark: i % 4 === 0,
    });
  }
}

export function drawRecallPulse(c: CanvasRenderingContext2D, p: RecallPulse, o: Vec, k: number, dark: boolean) {
  const prog = p.t / RECALL_PULSE_DUR, px = o.x + p.x * k, py = o.y + p.y * k;
  const maxR = 1100 * k, halo = Math.max(1, maxR * 0.45);
  c.save();
  if (dark) c.globalCompositeOperation = "lighter";
  const glow = c.createRadialGradient(px, py, 0, px, py, halo);
  glow.addColorStop(0, rgba(p.color, 0.34 * (1 - prog)));
  glow.addColorStop(0.45, rgba(p.color, 0.1 * (1 - prog)));
  glow.addColorStop(1, rgba(p.color, 0));
  c.fillStyle = glow; c.beginPath(); c.arc(px, py, halo, 0, TAU); c.fill();
  for (let i = 0; i < 3; i++) {
    const ring = recallRing(prog, i, maxR);
    if (ring.alpha <= 0) continue;
    c.globalAlpha = ring.alpha; c.strokeStyle = i === 1 ? p.good : p.color;
    c.lineWidth = Math.max(1.5, (5 - i * 1.2) * k * (1 - prog * 0.6));
    c.beginPath(); c.arc(px, py, ring.radius, 0, TAU); c.stroke();
  }
  c.restore();
}
