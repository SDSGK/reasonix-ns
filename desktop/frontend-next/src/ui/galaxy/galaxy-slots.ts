// Slot allocation for both galaxy systems: the home spiral keeps its arm
// grouping without stacking stars, and the orbit rings fill evenly. Slots are
// reserved BEFORE a flight starts and stay owned by a star, so a launch or
// recall never reshuffles everyone else's position mid-flight.
import { ORB_SCALE, SATELLITE_GAP, satelliteRadius, starOrbRadius } from "./canvasMath";

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Near-Earth stars used as home-port galaxy names, nearest first. */
export const HOME_NAMES = ["比邻星", "南门二", "巴纳德星", "天狼星"] as const;

/** Home directions clockwise from top: up, right, down, left. */
export const HOME_DIRS = [
  { x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 },
] as const;

/** Extra radius covering the largest planet + its moon orbit outside a disc. */
export const HOME_DISC_MARGIN = 92;

/** Centre-to-centre radius of the four home galaxies around the centred orbit.
 *  Every home↔orbit and home↔home pair keeps >= clear world units of gap. */
export function homeCompassDistance(homeR: number, orbitR: number, clear = 420): number {
  const hr = homeR * 1.02 + HOME_DISC_MARGIN, orr = orbitR * 1.06 + HOME_DISC_MARGIN;
  return Math.max(hr + orr + clear, (2 * hr + clear) / Math.SQRT2);
}

/** Deterministic pseudo-random port assignment: a project always returns to
 *  the same home port across refreshes, while ports stay roughly balanced. */
export function homePortOf(id: string, salt = "port"): number {
  let h = 2166136261;
  for (const ch of id + salt) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0) % HOME_NAMES.length;
}

/** Minimum world-space distance between two home stars. Larger than the
 *  widest possible sphere diameter (2 * 51.52 * 1.28 ≈ 131.9) so enlarged
 *  planets never cover each other, with room left for labels/decor. */
export const HOME_MIN_SEP = 190;

/** Shortest signed angular delta, used when easing a slot toward its goal. */
export function angleDelta(from: number, to: number): number {
  return ((to - from + Math.PI) % TAU + TAU) % TAU - Math.PI;
}

/** Home slots keep the arm grouping, but push any two stars whose labels would
 *  overlap onto an outer band (or the next angle at the rim). Stars already
 *  settled at home keep their exact slot; only newcomers are placed around
 *  them, so a launch/recall never slides the remaining home stars. */
export function allocateHomeSlots<T extends {
  id: string; arm: number; u: number; jitterA: number; jitterR: number;
  radius?: number;
  homeAngle: number; homeU: number; homeAngleGoal: number; homeUGoal: number; homeSlotAssigned: boolean;
}>(stars: T[], layout: { arms: number; twist: number; squash: number; homeR: number }): void {
  const scale = Math.max(120, layout.homeR);
  // Normalised separation in the squashed disc coordinates, derived from the
  // actual sphere radii so two large planets can never stack on each other.
  const sepOf = (a: T, b: T) => Math.max(
    HOME_MIN_SEP,
    ((a.radius ?? 16.8) + (b.radius ?? 16.8)) * ORB_SCALE + 28,
  ) / scale;
  const hardOf = (a: T, b: T) => ((a.radius ?? 16.8) + (b.radius ?? 16.8)) * ORB_SCALE + 8;
  const placed: { x: number; y: number; star: T }[] = [];
  const existing = stars.filter((s) => s.homeSlotAssigned)
    .sort((a, b) => b.homeUGoal - a.homeUGoal || a.id.localeCompare(b.id));
  for (const s of existing) {
    placed.push({
      x: Math.cos(s.homeAngleGoal) * s.homeUGoal,
      y: Math.sin(s.homeAngleGoal) * s.homeUGoal * layout.squash,
      star: s,
    });
  }
  const ordered = stars.filter((s) => !s.homeSlotAssigned)
    .sort((a, b) => b.u - a.u || a.id.localeCompare(b.id));
  for (const s of ordered) {
    const th0 = (s.arm * TAU) / layout.arms + layout.twist * s.u + s.jitterA;
    const u0 = (0.32 + 0.64 * Math.pow(s.u, 0.9)) * (1 + s.jitterR);
    const px0 = Math.cos(th0) * u0, py0 = Math.sin(th0) * u0 * layout.squash;
    // Candidate slots: the preferred arm point first, then a deterministic
    // (u, angle) lattice sorted by distance to it, so arm grouping survives
    // and the result is stable across refreshes.
    const candidates: { th: number; u: number; x: number; y: number; d0: number }[] = [];
    const push = (th: number, u: number) => {
      const x = Math.cos(th) * u, y = Math.sin(th) * u * layout.squash;
      candidates.push({ th, u, x, y, d0: Math.hypot(x - px0, y - py0) });
    };
    push(th0, u0);
    for (let ring = 0; ring < 10; ring++) {
      const u = clamp(0.28 + ring * 0.078, 0.28, 0.98);
      const steps = Math.max(10, Math.ceil((TAU * u) / 0.18));
      for (let i = 0; i < steps; i++) push(th0 + (i / steps) * TAU, u);
    }
    candidates.sort((a, b) => a.d0 - b.d0 || a.u - b.u || a.th - b.th);
    let chosen = candidates[0];
    let found = false;
    // Relax label spacing first, but never below the hard sphere diameter.
    for (const relax of [1, 0.9, 0.8]) {
      let hit = false;
      for (const c of candidates) {
        if (placed.every((p) => Math.hypot(c.x - p.x, c.y - p.y) >= Math.min(sepOf(s, p.star) * relax, hardOf(s, p.star)))) {
          chosen = c; hit = true; break;
        }
      }
      if (hit) { found = true; break; }
    }
    if (!found) {
      // Extreme density: pick the point with the least sphere overlap.
      let bestOverlap = Infinity;
      for (const c of candidates) {
        const worst = placed.reduce((m, p) => Math.min(m, Math.hypot(c.x - p.x, c.y - p.y) - hardOf(s, p.star)), Infinity);
        if (-worst < bestOverlap) { bestOverlap = -worst; chosen = c; }
      }
    }
    const th = chosen.th, u = clamp(chosen.u, 0.28, 0.98);
    s.homeAngleGoal = th;
    s.homeUGoal = u;
    s.homeAngle = th;
    s.homeU = u;
    s.homeSlotAssigned = true;
    placed.push({ x: Math.cos(th) * u, y: Math.sin(th) * u * layout.squash, star: s });
  }
}

// Wide enough for the star's centred label (~120px) at 150% zoom, and few
// stars per ring so adjacent labels never collide.
export const ORBIT_FIRST = 4;
export const ORBIT_STEP = 2;

/** Reserve a stable orbit slot for each star. Stars that already own a slot
 *  keep it untouched; a newcomer takes the widest angular gap in the first
 *  ring with room, so no existing star ever teleports and the ring stays
 *  evenly spread. ringGoal/phaseGoal are the reservation; frame() eases the
 *  displayed ring/phase toward them. */
export function allocateOrbitSlots<T extends {
  id: string; seq: number;
  ring: number; phase: number; ringGoal: number; phaseGoal: number; slotAssigned: boolean;
}>(stars: T[]): void {
  const ordered = [...stars].sort((a, b) => a.seq - b.seq || a.id.localeCompare(b.id));
  const rings: T[][] = [];
  for (const s of ordered) {
    if (!s.slotAssigned) continue;
    const at = clamp(Math.round(s.ringGoal), 0, 12);
    while (rings.length <= at) rings.push([]);
    rings[at].push(s);
  }
  for (const s of ordered) {
    if (s.slotAssigned) continue;
    let at = rings.findIndex((ring, i) => ring.length < ORBIT_FIRST + ORBIT_STEP * i);
    if (at < 0) { rings.push([]); at = rings.length - 1; }
    const existing = rings[at].map((x) => ((x.phaseGoal % TAU) + TAU) % TAU).sort((a, b) => a - b);
    let phase = 0.7 * at;
    if (existing.length > 0) {
      let best = -1, mid = existing[0];
      for (let i = 0; i < existing.length; i++) {
        const cur = existing[i];
        const next = i + 1 < existing.length ? existing[i + 1] : existing[0] + TAU;
        if (next - cur > best) { best = next - cur; mid = cur + best / 2; }
      }
      phase = mid % TAU;
    }
    s.ringGoal = at;
    s.phaseGoal = phase;
    // A new reservation starts at its own slot: its position is still at home
    // until launch, so the flight aims at the final slot from the first frame.
    s.ring = at;
    s.phase = phase;
    s.slotAssigned = true;
    rings[at].push(s);
  }
}

export interface SatelliteCandidate {
  id: string;
  parentId?: string;
  dependsOn?: string[];
  status?: { state?: string };
}

/** Resolve explicit parentId and dependsOn into single-parent satellite links
 *  (satelliteId -> hostId). Explicit parentId wins; a dependency A -> B makes
 *  B a satellite of A unless B already has a parent or B is A. Any edge that
 *  would close a parent chain is ignored so no star can orbit its own moon.
 *  A satellite started alone flies on its own until its host also runs, then
 *  the two combine into one planet+moon system. */
export function resolveSatellites<T extends SatelliteCandidate>(projects: readonly T[]): Map<string, string> {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const ids = new Set(byId.keys());
  const parents = new Map<string, string>();
  const live = (p: T | undefined) => p?.status?.state === "running" || p?.status?.state === "starting";
  const valid = (sat: string, host: string): boolean => {
    if (sat === host || !ids.has(sat) || !ids.has(host) || parents.has(sat)) return false;
    if (live(byId.get(sat)) && !live(byId.get(host))) return false;
    let cur: string | undefined = host;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      if (cur === sat) return false;
      seen.add(cur);
      cur = parents.get(cur);
    }
    return true;
  };
  for (const p of projects) {
    if (p.parentId && valid(p.id, p.parentId)) parents.set(p.id, p.parentId);
  }
  for (const p of projects) {
    for (const dep of p.dependsOn ?? []) {
      if (valid(dep, p.id)) parents.set(dep, p.id);
    }
  }
  return parents;
}

/** Hit-test stars at their actual drawn positions; the nearest sphere wins. */
export function hitStar<T extends { id: string; pos: { x: number; y: number }; radius: number }>(
  stars: readonly T[],
  screen: (v: { x: number; y: number }) => { x: number; y: number },
  k: number, x: number, y: number,
): T | null {
  let best: T | null = null, bd = Infinity;
  for (const s of stars) {
    const p = screen(s.pos);
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < Math.max(12, starOrbRadius(s.radius, k) + 6) && d < bd) { best = s; bd = d; }
  }
  return best;
}

/** Place centred star labels so two close stars never stack their names on
 *  top of each other. Tries outward (for satellites), above, below and sideways. */
export function planStarLabels<T extends {
  id: string; name: string; unrecognized: boolean; score: number; radius: number;
  pos: { x: number; y: number }; hostPos?: { x: number; y: number } | null;
}>(
  stars: readonly T[], origin: { x: number; y: number }, k: number,
  view: { w: number; h: number; selected: string | null },
): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  const taken: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const fs = clamp(11 * k, 10, 14);
  const ordered = [...stars].sort((a, b) =>
    (b.id === view.selected ? 1 : 0) - (a.id === view.selected ? 1 : 0) || b.score - a.score);
  const visible = ordered.map((s) => ({
    s,
    x: origin.x + s.pos.x * k,
    y: origin.y + s.pos.y * k,
    r: starOrbRadius(s.radius, k),
  })).filter((v) => v.x >= -200 && v.x <= view.w + 200 && v.y >= -80 && v.y <= view.h + 80);
  // Reserve every visible planet body first so an enlarged sphere can never
  // be covered by a neighbour's label.
  for (const v of visible) {
    const b = v.r * 1.1;
    taken.push({ x0: v.x - b, x1: v.x + b, y0: v.y - b, y1: v.y + b });
  }
  const isHost = (v: (typeof visible)[number]) =>
    visible.some((o) => o.s.hostPos && o.s.hostPos === v.s.pos);
  const place = (v: (typeof visible)[number], spots: { x: number; y: number }[], w: number) => {
    let chosen = spots[0], best = Infinity, free = false;
    for (const spot of spots) {
      const rect = { x0: spot.x - w / 2, x1: spot.x + w / 2, y0: spot.y - fs, y1: spot.y + 3 };
      const penalty = taken.reduce((sum, p) => {
        const ox = Math.min(rect.x1 + 4, p.x1) - Math.max(rect.x0, p.x0 - 4);
        const oy = Math.min(rect.y1 + 3, p.y1) - Math.max(rect.y0, p.y0 - 3);
        return sum + (ox > 0 && oy > 0 ? ox * oy : 0);
      }, 0);
      if (penalty === 0) { chosen = spot; free = true; taken.push(rect); break; }
      if (penalty < best) { best = penalty; chosen = spot; }
    }
    if (!free) taken.push({ x0: chosen.x - w / 2, x1: chosen.x + w / 2, y0: chosen.y - fs, y1: chosen.y + 3 });
    out.set(v.s.id, chosen);
  };
  // A host's label stays fixed outside the moon orbit; it never chases a moon
  // around its circle or swaps places with the satellite's name.
  for (const v of visible) {
    if (v.s.unrecognized || !isHost(v)) continue;
    const w = v.s.name.length * fs * 0.95;
    const moonOrbit = ((v.s.radius + satelliteRadius(v.s.radius)) * ORB_SCALE + SATELLITE_GAP) * k;
    const spot = { x: v.x, y: v.y - (v.r + moonOrbit + 12 + fs) };
    taken.push({ x0: spot.x - w / 2, x1: spot.x + w / 2, y0: spot.y - fs, y1: spot.y + 3 });
    out.set(v.s.id, spot);
  }
  for (const { s, x, y, r } of visible) {
    if (s.unrecognized || out.has(s.id)) continue;
    // Moons stay nameless until the reader clicks one; then its own name shows.
    if (s.hostPos && s.id !== view.selected) continue;
    const w = s.name.length * fs * 0.95, h = fs + 3;
    const gap = r * 1.25 + 8;
    const ux = s.hostPos ? x - origin.x - (s.hostPos.x - origin.x) * k : 0;
    const uy = s.hostPos ? y - origin.y - (s.hostPos.y - origin.y) * k : -1;
    const ulen = Math.hypot(ux, uy) || 1;
    const ox = ux / ulen, oy = uy / ulen;
    const outGap = gap + 6;
    const spots = [
      ...(s.hostPos ? [
        { x: x + ox * outGap, y: y + oy * outGap + fs * 0.35 },
        { x: x + ox * (outGap + 18), y: y + oy * (outGap + 18) + fs * 0.35 },
      ] : []),
      { x, y: y - gap },
      { x, y: y + gap + fs },
      { x, y: y - gap - h - 2 },
      { x, y: y + gap + fs + h + 2 },
      { x: x - w * 0.6, y: y - gap },
      { x: x + w * 0.6, y: y - gap },
      { x: x - w * 0.6, y: y + gap + fs },
      { x: x + w * 0.6, y: y + gap + fs },
      { x, y: y - gap - 2 * (h + 2) },
      { x, y: y + gap + fs + 2 * (h + 2) },
    ];
    place({ s, x, y, r }, spots, w);
  }
  return out;
}
