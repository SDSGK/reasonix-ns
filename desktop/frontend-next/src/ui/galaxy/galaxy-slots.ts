// Slot allocation for both galaxy systems: the home spiral keeps its arm
// grouping without stacking stars, and the orbit rings fill evenly. Slots are
// reserved BEFORE a flight starts and stay owned by a star, so a launch or
// recall never reshuffles everyone else's position mid-flight.
const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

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
  homeAngle: number; homeU: number; homeAngleGoal: number; homeUGoal: number; homeSlotAssigned: boolean;
}>(stars: T[], layout: { arms: number; twist: number; squash: number; homeR: number }): void {
  const minSep = 160 / Math.max(120, layout.homeR);
  const placed: { x: number; y: number }[] = [];
  const existing = stars.filter((s) => s.homeSlotAssigned)
    .sort((a, b) => b.homeUGoal - a.homeUGoal || a.id.localeCompare(b.id));
  for (const s of existing) {
    placed.push({
      x: Math.cos(s.homeAngleGoal) * s.homeUGoal,
      y: Math.sin(s.homeAngleGoal) * s.homeUGoal * layout.squash,
    });
  }
  const ordered = stars.filter((s) => !s.homeSlotAssigned)
    .sort((a, b) => b.u - a.u || a.id.localeCompare(b.id));
  for (const s of ordered) {
    let th = (s.arm * TAU) / layout.arms + layout.twist * s.u + s.jitterA;
    let u = (0.32 + 0.64 * Math.pow(s.u, 0.9)) * (1 + s.jitterR);
    for (let attempt = 0; attempt < 24; attempt++) {
      const x = Math.cos(th) * u, y = Math.sin(th) * u * layout.squash;
      if (!placed.some((p) => Math.hypot(x - p.x, y - p.y) < minSep)) break;
      u += 0.09;
      if (u > 0.98) { u = 0.32; th += 0.48; }
    }
    s.homeAngleGoal = th;
    s.homeUGoal = clamp(u, 0.28, 0.98);
    s.homeAngle = th;
    s.homeU = s.homeUGoal;
    s.homeSlotAssigned = true;
    placed.push({
      x: Math.cos(th) * s.homeUGoal,
      y: Math.sin(th) * s.homeUGoal * layout.squash,
    });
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

/** Place centred star labels so two close stars never stack their names on
 *  top of each other. Tries above, below, higher/lower and sideways. */
export function planStarLabels<T extends { id: string; name: string; unrecognized: boolean; score: number; radius: number; pos: { x: number; y: number } }>(
  stars: readonly T[], origin: { x: number; y: number }, k: number,
  view: { w: number; h: number; selected: string | null },
): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  const taken: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const fs = clamp(11 * k, 10, 14);
  const ordered = [...stars].sort((a, b) =>
    (b.id === view.selected ? 1 : 0) - (a.id === view.selected ? 1 : 0) || b.score - a.score);
  for (const s of ordered) {
    if (s.unrecognized) continue;
    const x = origin.x + s.pos.x * k, y = origin.y + s.pos.y * k;
    const r = s.radius * k;
    if (x < -200 || x > view.w + 200 || y < -80 || y > view.h + 80) continue;
    const w = s.name.length * fs * 0.95, h = fs + 3;
    const spots = [
      { x, y: y - r - 8 },
      { x, y: y + r + 8 + fs },
      { x, y: y - r - 8 - h - 2 },
      { x, y: y + r + 8 + fs + h + 2 },
      { x: x - w * 0.6, y: y - r - 8 },
      { x: x + w * 0.6, y: y - r - 8 },
    ];
    let chosen = spots[0];
    for (const spot of spots) {
      const rect = { x0: spot.x - w / 2, x1: spot.x + w / 2, y0: spot.y - fs, y1: spot.y + 3 };
      if (!taken.some((p) => rect.x0 < p.x1 + 4 && rect.x1 + 4 > p.x0 && rect.y0 < p.y1 + 3 && rect.y1 + 3 > p.y0)) {
        chosen = spot; taken.push(rect); break;
      }
    }
    out.set(s.id, chosen);
  }
  return out;
}
