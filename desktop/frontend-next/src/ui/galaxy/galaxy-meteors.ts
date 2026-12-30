import { TAU, rgba, type Vec } from "./canvasMath";
import { ORBIT_CORE, ORBIT_GAP } from "./galaxy-orb-sprite";
import type { Layout } from "./galaxy-camera";
import type { GalaxyDomain } from "./palette";

export interface Meteor {
  ring: number; r: number; th: number; sp: number;
  size: number; spin: number; shape: number[];
}

export function meteorPos(m: Meteor, t: number, L: Layout): Vec {
  const a = m.th + t * m.sp, r = ORBIT_CORE + ORBIT_GAP * m.ring + m.r;
  const x = Math.cos(a) * r, y = Math.sin(a) * r * 0.86;
  return { x: L.orbit.x + x * Math.cos(L.orbitTilt) - y * Math.sin(L.orbitTilt),
    y: L.orbit.y + x * Math.sin(L.orbitTilt) + y * Math.cos(L.orbitTilt) };
}

/** Background asteroids: slow drift, soft glow, short fading trail and twinkle.
 *  Purely decorative — never added to star hit-testing or label layout. */
export function paintMeteors(
  c: CanvasRenderingContext2D, meteors: Meteor[], L: Layout, rings: number,
  o: Vec, k: number, w: number, h: number, D: GalaxyDomain, t: number,
): void {
  for (const m of meteors) {
    if (m.ring >= rings) continue;
    const p = meteorPos(m, t, L), x = o.x + p.x * k, y = o.y + p.y * k;
    if (x < -8 || x > w + 8 || y < -8 || y > h + 8) continue;
    const s = Math.max(0.9, m.size * k), a = m.spin + t * m.sp * 2;
    const twinkle = 0.62 + 0.38 * Math.sin(t * 1.4 + m.spin * 5);
    const tail = meteorPos(m, Math.max(0, t - 1.2), L);
    const tx = o.x + tail.x * k, ty = o.y + tail.y * k;
    const grad = typeof c.createLinearGradient === "function" ? c.createLinearGradient(tx, ty, x, y) : null;
    if (grad) { grad.addColorStop(0, rgba(D.core, 0)); grad.addColorStop(1, rgba(D.core, 0.28 * twinkle)); }
    c.strokeStyle = grad ?? rgba(D.core, 0.22 * twinkle);
    c.lineWidth = Math.max(0.7, s * 0.55);
    c.beginPath(); c.moveTo(tx, ty); c.lineTo(x, y); c.stroke();
    c.fillStyle = rgba(D.core, 0.12 * twinkle);
    c.beginPath(); c.arc(x, y, s * 2.2, 0, TAU); c.fill();
    const light = Math.atan2(L.orbit.y - p.y, L.orbit.x - p.x);
    c.fillStyle = rgba(D.outer, 0.5 * twinkle);
    c.strokeStyle = rgba(D.core, 0.28 * twinkle);
    c.lineWidth = Math.max(0.5, 0.6 * k);
    c.beginPath();
    let fx = 0, fy = 0;
    for (let i = 0; i < m.shape.length; i++) {
      const ang = a + (i / m.shape.length) * TAU, rr = s * m.shape[i];
      const px = x + Math.cos(ang) * rr, py = y + Math.sin(ang) * rr;
      if (i === 0) { fx = px; fy = py; c.moveTo(px, py); } else c.lineTo(px, py);
    }
    c.lineTo(fx, fy); c.fill(); c.stroke();
    c.fillStyle = rgba(D.core, 0.55 * twinkle);
    c.beginPath(); c.arc(x + Math.cos(light) * s * 0.45, y + Math.sin(light) * s * 0.45, Math.max(0.55, s * 0.32), 0, TAU); c.fill();
  }
}
