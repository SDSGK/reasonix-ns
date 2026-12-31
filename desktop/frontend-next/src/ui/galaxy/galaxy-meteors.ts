import { TAU, mulberry32, rgba, type Vec } from "./canvasMath";

// Planet debris drifts in WORLD space, not on the screen: it is anchored to the
// galaxy field like a tiny fragment of the star map, so dragging or zooming the
// camera moves it with everything else instead of sliding like a fixed backdrop.
export interface Meteor {
  kind: "rock" | "shooting";
  /** Normalized position inside the debris field (0..1 across the span). */
  x: number; y: number;
  /** Travel direction in radians. */
  angle: number;
  speed: number;   // world units per second
  size: number;    // world units radius
  spin: number;    // self-rotation (rad/s)
  twinkle: number; // twinkle phase
  shape: number[]; // rock outline radii, unit scale
  offset: number;  // phase offset in seconds
  period: number;  // full loop in seconds (shooting stars wait between passes)
  duty: number;    // fraction of the loop a shooting star is on screen
}

export interface MeteorField { cx: number; cy: number; w: number; h: number }
export interface MeteorColors { light: string; warm: string; glow: string }
export interface MeteorPlace { x: number; y: number; tx: number; ty: number; alpha: number; size: number }

const SPAN_FACTOR = 1.3;
const ROCK_MIN_PX = 1.2;
const ROCK_MAX_PX = 5;

const mod1 = (v: number) => ((v % 1) + 1) % 1;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** On-screen radius of a rock: real world size scaled by zoom, kept tiny so a
 *  fragment never competes with planets and never vanishes at far zoom. */
export const rockScreenSize = (size: number, k: number): number =>
  Math.max(ROCK_MIN_PX, Math.min(ROCK_MAX_PX, size * k));

export function debrisField(bounds: { cx: number; cy: number; w: number; h: number }): MeteorField {
  return { cx: bounds.cx, cy: bounds.cy, w: bounds.w * SPAN_FACTOR, h: bounds.h * SPAN_FACTOR };
}

/** Small rocks scattered across the whole star field plus a few shooting
 *  stars that cross it now and then. Sizes stay well under any planet. */
export function seedMeteors(seed = 20261231): Meteor[] {
  const rnd = mulberry32(seed);
  const out: Meteor[] = [];
  // Jittered grid instead of pure random: the debris covers the whole sky
  // evenly, so no part of the field looks empty at any moment.
  const cols = 6, rows = 5;
  for (let i = 0; i < cols * rows; i++) {
    const x = ((i % cols) + 0.1 + rnd() * 0.8) / cols;
    const y = (Math.floor(i / cols) + 0.1 + rnd() * 0.8) / rows;
    out.push({
      kind: "rock", x, y, angle: rnd() * TAU,
      speed: 2.5 + rnd() * 7, size: 2.4 + rnd() * 5.2, spin: (rnd() - 0.5) * 0.8,
      twinkle: rnd() * TAU, shape: Array.from({ length: 6 + Math.floor(rnd() * 3) }, () => 0.64 + rnd() * 0.46),
      offset: rnd() * 800, period: 0, duty: 1,
    });
  }
  for (let i = 0; i < 5; i++) {
    const angle = 0.42 + rnd() * 0.42;
    const speed = 320 + rnd() * 260;
    const period = 10 + rnd() * 14;
    out.push({
      kind: "shooting", x: 0.06 + rnd() * 0.88, y: 0.06 + rnd() * 0.6, angle,
      speed, size: 1.1 + rnd() * 0.9, spin: 0, twinkle: rnd() * TAU, shape: [],
      offset: rnd() * 160, period, duty: Math.min(0.22, 2.4 / period),
    });
  }
  return out;
}

/** World position of a meteor at time t, or null while a shooting star waits
 *  between passes. Rocks wrap around the padded star field and fade only in
 *  that outer margin, so every fragment belongs to the same world as the stars. */
export function meteorPlace(m: Meteor, t: number, field: MeteorField): MeteorPlace | null {
  const dx = Math.cos(m.angle), dy = Math.sin(m.angle);
  const spanW = field.w, spanH = field.h;
  if (m.kind === "rock") {
    const v = m.speed * (t + m.offset);
    const ux = ((((m.x * spanW + dx * v) % spanW) + spanW) % spanW) - spanW / 2;
    const uy = ((((m.y * spanH + dy * v) % spanH) + spanH) % spanH) - spanH / 2;
    const edge = Math.min(spanW / 2 - Math.abs(ux), spanH / 2 - Math.abs(uy));
    const margin = Math.min(spanW, spanH) * 0.08;
    const trail = m.size * 2.8;
    return {
      x: field.cx + ux, y: field.cy + uy,
      tx: field.cx + ux - dx * trail, ty: field.cy + uy - dy * trail,
      alpha: clamp01(edge / margin), size: m.size,
    };
  }
  const p = mod1((t + m.offset) / m.period);
  if (p > m.duty) return null;
  const prog = p / m.duty;
  const travel = (prog - 0.5) * Math.max(spanW, spanH) * 0.95;
  const x = field.cx + (m.x - 0.5) * spanW + dx * travel;
  const y = field.cy + (m.y - 0.5) * spanH + dy * travel;
  const trail = m.speed * 0.45;
  return {
    x, y, tx: x - dx * trail, ty: y - dy * trail,
    alpha: clamp01(prog / 0.1) * clamp01((1 - prog) / 0.1), size: m.size,
  };
}

/** Screen-space fade near the viewport border, so fragments ease in and out
 *  when the camera pushes them past the edge instead of popping. */
function edgeFade(x: number, y: number, w: number, h: number): number {
  const m = 26;
  return clamp01(Math.min(x + m, w - x, y + m, h - y) / m);
}

function paintRock(c: CanvasRenderingContext2D, m: Meteor, x: number, y: number, tx: number, ty: number, s: number, a: number, colors: MeteorColors, t: number): void {
  const fade = a * (0.62 + 0.38 * Math.sin(t * 1.3 + m.twinkle));
  const grad = typeof c.createLinearGradient === "function" ? c.createLinearGradient(tx, ty, x, y) : null;
  if (grad) { grad.addColorStop(0, rgba(colors.glow, 0)); grad.addColorStop(1, rgba(colors.light, 0.2 * fade)); }
  c.strokeStyle = grad ?? rgba(colors.glow, 0.18 * fade);
  c.lineWidth = Math.max(0.6, s * 0.45);
  c.beginPath(); c.moveTo(tx, ty); c.lineTo(x, y); c.stroke();
  c.fillStyle = rgba(colors.glow, 0.1 * fade);
  c.beginPath(); c.arc(x, y, s * 2.2, 0, TAU); c.fill();
  const spin = m.twinkle + t * m.spin;
  c.beginPath();
  let fx = 0, fy = 0;
  for (let i = 0; i < m.shape.length; i++) {
    const ang = spin + (i / m.shape.length) * TAU, rr = s * m.shape[i];
    const px = x + Math.cos(ang) * rr, py = y + Math.sin(ang) * rr;
    if (i === 0) { fx = px; fy = py; c.moveTo(px, py); } else c.lineTo(px, py);
  }
  c.lineTo(fx, fy);
  c.fillStyle = rgba(colors.warm, 0.44 * fade);
  c.fill();
  c.strokeStyle = rgba(colors.light, 0.64 * fade);
  c.lineWidth = Math.max(0.5, s * 0.16);
  c.stroke();
  c.fillStyle = rgba(colors.light, 0.75 * fade);
  c.beginPath();
  c.arc(x + Math.cos(m.angle + 0.9) * s * 0.3, y + Math.sin(m.angle + 0.9) * s * 0.3, Math.max(0.55, s * 0.24), 0, TAU);
  c.fill();
}

/** Draws the world-space debris over the star field. Purely decorative: never
 *  added to hit-testing, labels or slots. */
export function paintMeteors(
  c: CanvasRenderingContext2D, meteors: Meteor[], field: MeteorField, origin: Vec, k: number,
  w: number, h: number, colors: MeteorColors, t: number,
): void {
  c.save();
  for (const m of meteors) {
    const g = meteorPlace(m, t, field);
    if (!g || g.alpha <= 0.004) continue;
    const x = origin.x + g.x * k, y = origin.y + g.y * k;
    if (x < -160 || x > w + 160 || y < -160 || y > h + 160) continue;
    const alpha = g.alpha * edgeFade(x, y, w, h);
    if (alpha <= 0.004) continue;
    if (m.kind === "shooting") {
      const tx = origin.x + g.tx * k, ty = origin.y + g.ty * k;
      const head = Math.max(1, Math.min(2.6, g.size * k));
      const grad = typeof c.createLinearGradient === "function" ? c.createLinearGradient(tx, ty, x, y) : null;
      if (grad) {
        grad.addColorStop(0, rgba(colors.light, 0));
        grad.addColorStop(0.65, rgba(colors.warm, 0.3 * alpha));
        grad.addColorStop(1, rgba(colors.light, 0.95 * alpha));
      }
      c.strokeStyle = grad ?? rgba(colors.light, 0.78 * alpha);
      c.lineWidth = Math.max(0.9, head * 0.9);
      c.beginPath(); c.moveTo(tx, ty); c.lineTo(x, y); c.stroke();
      c.fillStyle = rgba(colors.glow, 0.24 * alpha);
      c.beginPath(); c.arc(x, y, head * 3, 0, TAU); c.fill();
      c.fillStyle = rgba(colors.light, 0.95 * alpha);
      c.beginPath(); c.arc(x, y, head * 0.8, 0, TAU); c.fill();
    } else {
      const s = rockScreenSize(g.size, k);
      const tx = origin.x + g.tx * k, ty = origin.y + g.ty * k;
      const len = Math.hypot(tx - x, ty - y), maxLen = s * 4.2;
      const px = len > maxLen && len > 0 ? x + (tx - x) * (maxLen / len) : tx;
      const py = len > maxLen && len > 0 ? y + (ty - y) * (maxLen / len) : ty;
      paintRock(c, m, x, y, px, py, s, alpha, colors, t);
    }
  }
  c.restore();
}

/** Unit vector of a meteor's travel, for tests and callers. */
export const meteorDirection = (m: Meteor): Vec => ({ x: Math.cos(m.angle), y: Math.sin(m.angle) });
