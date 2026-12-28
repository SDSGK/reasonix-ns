import { SWAY_CLEAR_MARGIN, type Vec } from "./canvasMath";
import { HOME_DIRS, HOME_NAMES, ORBIT_FIRST, ORBIT_STEP, homeCompassDistance } from "./galaxy-slots";
import { ORBIT_CORE, ORBIT_GAP } from "./galaxy-orb-sprite";

export interface Layout { homes: Vec[]; orbit: Vec; homeR: number; orbitR: number; arms: number; twist: number; squash: number; orbitTilt: number; homeTilt: number; portrait: boolean }
export interface Bounds { cx: number; cy: number; w: number; h: number }
export type FpsTier = 60 | 30 | 15;
const HOME_MIN = 240, HOME_MAX = 520, GROWTH = 700;
const FPS_BUDGET_MS: Record<FpsTier, number> = { 60: 1000 / 60, 30: 1000 / 30, 15: 1000 / 15 };
export const focusEase = (t: number): number => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export function chooseFpsTier(avgMs: number, current: FpsTier, cap: FpsTier = 60, gapMs = 0): FpsTier {
  const load = Math.max(avgMs, gapMs > 0 ? gapMs * 0.55 : 0);
  if (load > FPS_BUDGET_MS[current] * 0.85) return current === 60 ? 30 : 15;
  const next: FpsTier = current === 15 ? 30 : 60;
  return current < cap && avgMs < FPS_BUDGET_MS[next] * 0.5 && (gapMs <= 0 || gapMs < FPS_BUDGET_MS[next] * 1.3) ? next : current;
}

export function layoutOf(stars: { uses: number }[], portrait: boolean): Layout {
  const total = stars.reduce((s, p) => s + p.uses, 0);
  const homeR = HOME_MIN + (HOME_MAX - HOME_MIN) * (1 - Math.exp(-(total / HOME_NAMES.length) / GROWTH));
  let rings = 0;
  for (let cap = 0; cap < stars.length; rings++) cap += ORBIT_FIRST + ORBIT_STEP * rings;
  const orbitR = Math.max(110, ORBIT_CORE + ORBIT_GAP * rings + 38);
  const dist = homeCompassDistance(homeR, orbitR, 420 + SWAY_CLEAR_MARGIN);
  return {
    homes: HOME_DIRS.map((d) => ({ x: d.x * dist, y: d.y * dist })), orbit: { x: 0, y: 0 },
    homeR, orbitR, arms: 2, twist: 2.6, squash: 0.78, homeTilt: -0.32, orbitTilt: 0.38, portrait,
  };
}
export function boundsOf(L: Layout): Bounds {
  const hw = L.homeR * 1.02, hh = L.homeR * L.squash * 1.06;
  const ow = L.orbitR * 1.06, oh = L.orbitR * 0.86 * 1.06;
  let x0 = L.orbit.x - ow, x1 = L.orbit.x + ow, y0 = L.orbit.y - oh, y1 = L.orbit.y + oh;
  for (const h of L.homes) {
    x0 = Math.min(x0, h.x - hw); x1 = Math.max(x1, h.x + hw); y0 = Math.min(y0, h.y - hh); y1 = Math.max(y1, h.y + hh);
  }
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 + 96 };
}
export function backdropParallax(panX: number, panY: number, margin: number): Vec {
  const lim = margin * 0.6;
  return {
    x: Math.max(-lim, Math.min(lim, panX * 0.22)),
    y: Math.max(-lim, Math.min(lim, panY * 0.22)),
  };
}
export function cloneLayout(L: Layout): Layout {
  return { ...L, homes: L.homes.map((h) => ({ ...h })), orbit: { ...L.orbit } };
}
