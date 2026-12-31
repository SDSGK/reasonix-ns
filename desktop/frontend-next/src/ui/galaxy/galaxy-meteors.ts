import { TAU, mulberry32, rgba, type Vec } from "./canvasMath";

// Background meteors live in screen space rather than on the orbital rings:
// the previous ring-bound version was hidden behind the galaxies and most of
// its rocks sat outside the visible field on large layouts, so the decor never
// showed up. These drift across the whole canvas, always visible, and keep a
// small parallax so dragging the sky feels layered without swimming against it.
export interface Meteor {
  kind: "rock" | "shooting";
  /** Midpoint of the path as a fraction of the canvas (0..1). */
  x: number; y: number;
  /** Travel direction in radians. */
  angle: number;
  speed: number;   // px/s at the 760px reference size
  size: number;    // px radius at the reference size
  spin: number;    // self-rotation speed (rad/s)
  twinkle: number; // twinkle phase
  shape: number[]; // rock outline radii, unit scale
  offset: number;  // phase offset in seconds
  period: number;  // full loop in seconds
  duty: number;    // fraction of the loop the body is on screen
  depth: number;   // parallax strength shared by x and y
}

export interface MeteorColors { light: string; warm: string; glow: string }
export interface MeteorPlace { x: number; y: number; tx: number; ty: number; alpha: number; scale: number }

const PAD = 90;
const REF = 760;

const mod1 = (v: number) => ((v % 1) + 1) % 1;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Rocks drift slowly across the whole canvas in random directions; a few
 *  shooting stars cross quickly now and then at a mostly diagonal slant. */
export function seedMeteors(seed = 20261231): Meteor[] {
  const rnd = mulberry32(seed);
  const out: Meteor[] = [];
  for (let i = 0; i < 22; i++) {
    const angle = rnd() * TAU;
    out.push({
      kind: "rock", x: 0.04 + rnd() * 0.92, y: 0.04 + rnd() * 0.92, angle,
      speed: 6 + rnd() * 16, size: 2.4 + rnd() * 4.6, spin: (rnd() - 0.5) * 0.9,
      twinkle: rnd() * TAU, shape: Array.from({ length: 6 + Math.floor(rnd() * 3) }, () => 0.62 + rnd() * 0.5),
      offset: rnd() * 600, period: 0, duty: 1, depth: 0.07 + rnd() * 0.09,
    });
  }
  for (let i = 0; i < 5; i++) {
    const angle = 0.42 + rnd() * 0.42; // downward-right slant
    const speed = 220 + rnd() * 180;
    const span = 1.5 * Math.hypot(REF, 760);
    out.push({
      kind: "shooting", x: 0.08 + rnd() * 0.84, y: 0.04 + rnd() * 0.62, angle,
      speed, size: 1.1 + rnd() * 1.1, spin: 0, twinkle: rnd() * TAU,
      shape: [], offset: rnd() * 90, period: 9 + rnd() * 11, duty: Math.min(0.2, span / speed / (9 + rnd() * 11)),
      depth: 0.12 + rnd() * 0.06,
    });
  }
  return out;
}

/** Where a meteor is on the canvas at time t, or null while a shooting star
 *  waits between passes. Rocks wrap around the padded viewport so a full sky of
 *  them is always drifting through, fading only in the margin just off screen.
 *  Panning moves each one with the sky (same sign as the camera) by its depth,
 *  so the backdrop shifts less than the stars and never opposes them. */
export function meteorPlace(m: Meteor, t: number, w: number, h: number, panX = 0, panY = 0): MeteorPlace | null {
  const scale = Math.max(0.55, Math.min(1.8, Math.min(w, h) / REF));
  const dx = Math.cos(m.angle), dy = Math.sin(m.angle);
  if (m.kind === "rock") {
    const spanX = w + PAD * 2, spanY = h + PAD * 2, v = m.speed * scale * (t + m.offset);
    const wx = ((((m.x * spanX + dx * v) % spanX) + spanX) % spanX) - PAD;
    const wy = ((((m.y * spanY + dy * v) % spanY) + spanY) % spanY) - PAD;
    const edge = Math.min(wx + PAD, w + PAD - wx, wy + PAD, h + PAD - wy);
    const trail = m.size * scale * 3.2;
    return { x: wx + panX * m.depth, y: wy + panY * m.depth, tx: wx - dx * trail + panX * m.depth, ty: wy - dy * trail + panY * m.depth, alpha: clamp01(edge / PAD), scale };
  }
  const p = mod1((t + m.offset) / m.period);
  if (p > m.duty) return null;
  const prog = p / m.duty;
  const span = Math.hypot(w, h) * 1.5;
  const midX = m.x * (w + PAD * 2) - PAD, midY = m.y * (h + PAD * 2) - PAD;
  const travel = (prog - 0.5) * span;
  const x = midX + dx * travel + panX * m.depth, y = midY + dy * travel + panY * m.depth;
  const alpha = clamp01(prog / 0.1) * clamp01((1 - prog) / 0.1);
  const trail = Math.min(150, m.speed * 0.55) * scale;
  return { x, y, tx: x - dx * trail, ty: y - dy * trail, alpha, scale };
}

function paintRock(c: CanvasRenderingContext2D, m: Meteor, g: MeteorPlace, colors: MeteorColors, t: number): void {
  const s = Math.max(1.4, m.size * g.scale);
  const a = g.alpha * (0.62 + 0.38 * Math.sin(t * 1.3 + m.twinkle));
  const tx = g.x - Math.cos(m.angle) * s * 3.2 * 2, ty = g.y - Math.sin(m.angle) * s * 3.2 * 2;
  const grad = typeof c.createLinearGradient === "function" ? c.createLinearGradient(tx, ty, g.x, g.y) : null;
  if (grad) { grad.addColorStop(0, rgba(colors.glow, 0)); grad.addColorStop(1, rgba(colors.light, 0.2 * a)); }
  c.strokeStyle = grad ?? rgba(colors.glow, 0.18 * a);
  c.lineWidth = Math.max(0.7, s * 0.45);
  c.beginPath(); c.moveTo(tx, ty); c.lineTo(g.x, g.y); c.stroke();
  // Soft halo so a small rock still reads against the nebula clouds.
  c.fillStyle = rgba(colors.glow, 0.1 * a);
  c.beginPath(); c.arc(g.x, g.y, s * 2.4, 0, TAU); c.fill();
  const spin = m.twinkle + t * m.spin;
  c.beginPath();
  let fx = 0, fy = 0;
  for (let i = 0; i < m.shape.length; i++) {
    const ang = spin + (i / m.shape.length) * TAU, rr = s * m.shape[i];
    const px = g.x + Math.cos(ang) * rr, py = g.y + Math.sin(ang) * rr;
    if (i === 0) { fx = px; fy = py; c.moveTo(px, py); } else c.lineTo(px, py);
  }
  c.lineTo(fx, fy);
  c.fillStyle = rgba(colors.warm, 0.42 * a);
  c.fill();
  c.strokeStyle = rgba(colors.light, 0.62 * a);
  c.lineWidth = Math.max(0.55, s * 0.16);
  c.stroke();
  // Lit edge facing the drift direction keeps the faceted shape readable.
  c.fillStyle = rgba(colors.light, 0.72 * a);
  c.beginPath();
  c.arc(g.x + Math.cos(m.angle + 0.9) * s * 0.32, g.y + Math.sin(m.angle + 0.9) * s * 0.32, Math.max(0.6, s * 0.24), 0, TAU);
  c.fill();
}

function paintShooting(c: CanvasRenderingContext2D, m: Meteor, g: MeteorPlace, colors: MeteorColors, t: number): void {
  const a = g.alpha * (0.75 + 0.25 * Math.sin(t * 6 + m.twinkle));
  const grad = typeof c.createLinearGradient === "function" ? c.createLinearGradient(g.tx, g.ty, g.x, g.y) : null;
  if (grad) {
    grad.addColorStop(0, rgba(colors.light, 0));
    grad.addColorStop(0.65, rgba(colors.warm, 0.28 * a));
    grad.addColorStop(1, rgba(colors.light, 0.92 * a));
  }
  c.strokeStyle = grad ?? rgba(colors.light, 0.75 * a);
  c.lineWidth = Math.max(0.9, m.size * g.scale * 0.9);
  c.lineCap = "round";
  c.beginPath(); c.moveTo(g.tx, g.ty); c.lineTo(g.x, g.y); c.stroke();
  c.fillStyle = rgba(colors.glow, 0.22 * a);
  c.beginPath(); c.arc(g.x, g.y, m.size * g.scale * 3.2, 0, TAU); c.fill();
  c.fillStyle = rgba(colors.light, 0.95 * a);
  c.beginPath(); c.arc(g.x, g.y, Math.max(0.9, m.size * g.scale * 0.85), 0, TAU); c.fill();
}

/** Draws the decorative meteor layer. Purely visual: nothing here is added to
 *  star hit-testing, labels or slots. */
export function paintMeteors(
  c: CanvasRenderingContext2D, meteors: Meteor[], w: number, h: number,
  panX: number, panY: number, colors: MeteorColors, t: number,
): void {
  c.save();
  for (const m of meteors) {
    const g = meteorPlace(m, t, w, h, panX, panY);
    if (!g || g.alpha <= 0.004) continue;
    if (g.x < -180 || g.x > w + 180 || g.y < -180 || g.y > h + 180) continue;
    if (m.kind === "shooting") paintShooting(c, m, g, colors, t);
    else paintRock(c, m, g, colors, t);
  }
  c.restore();
}

/** Unit vector of a meteor's travel, for tests and callers. */
export const meteorDirection = (m: Meteor): Vec => ({ x: Math.cos(m.angle), y: Math.sin(m.angle) });
