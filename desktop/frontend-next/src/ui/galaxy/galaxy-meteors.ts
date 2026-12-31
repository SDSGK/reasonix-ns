import { TAU, mulberry32, rgba, type Vec } from "./canvasMath";

// Planet debris lives in WORLD space and travels straight in one direction:
// each rock spawns outside the viewport, drifts across the star field, leaves
// the window and is replaced by a fresh one off-screen. Nothing loops or wraps
// inside the visible sky, so dragging and zooming move debris with the stars.
export interface Meteor {
  kind: "rock" | "shooting";
  x: number; y: number;   // world position
  dir: number;            // travel direction (radians), fixed for this life
  speed: number;          // world units per second
  size: number;           // world units radius
  spin: number; twinkle: number; shape: number[];
  alive: boolean;         // false while waiting to spawn off-screen
  wait: number;           // seconds until the next spawn
}

/** The visible world rectangle and its zoom, used to spawn off-screen and to
 *  retire fragments once they have left the window. */
export interface MeteorView { x0: number; y0: number; x1: number; y1: number; k: number }
export interface MeteorColors { light: string; warm: string; glow: string }

const ROCK_MIN_PX = 1.2;
const ROCK_MAX_PX = 5;
const EDGE_FADE_PX = 26;
const EXIT_PX = 100;

/** On-screen radius of a rock: world size scaled by zoom, kept small so a
 *  fragment never competes with a planet and never vanishes at far zoom. */
export const rockScreenSize = (size: number, k: number): number =>
  Math.max(ROCK_MIN_PX, Math.min(ROCK_MAX_PX, size * k));

function newMeteor(kind: Meteor["kind"], wait: number): Meteor {
  return { kind, x: 0, y: 0, dir: 0, speed: 0, size: 0, spin: 0, twinkle: 0, shape: [], alive: false, wait };
}

/** The sky's complement of fragments. They start waiting and are placed just
 *  outside the window on the first ticks, so the opening frame never shows one
 *  popping in mid-screen. */
export function seedMeteors(seed = 20261231): Meteor[] {
  const rnd = mulberry32(seed);
  const out: Meteor[] = [];
  for (let i = 0; i < 28; i++) out.push(newMeteor("rock", (i / 28) * 3 + rnd() * 0.5));
  for (let i = 0; i < 5; i++) out.push(newMeteor("shooting", 2 + i * 2 + rnd() * 2));
  return out;
}

/** Places one fragment just outside the viewport, aimed through a random point
 *  inside it, so its whole path crosses the window and then exits. */
export function spawnMeteor(m: Meteor, view: MeteorView, rnd: () => number): void {
  const pad = (28 + rnd() * 60) / Math.max(0.05, view.k);
  const vw = Math.max(1, view.x1 - view.x0), vh = Math.max(1, view.y1 - view.y0);
  const side = Math.floor(rnd() * 4);
  if (side === 0) { m.x = view.x0 - pad; m.y = view.y0 + rnd() * vh; }
  else if (side === 1) { m.x = view.x1 + pad; m.y = view.y0 + rnd() * vh; }
  else if (side === 2) { m.x = view.x0 + rnd() * vw; m.y = view.y0 - pad; }
  else { m.x = view.x0 + rnd() * vw; m.y = view.y1 + pad; }
  const tx = view.x0 + vw * (0.15 + rnd() * 0.7), ty = view.y0 + vh * (0.15 + rnd() * 0.7);
  m.dir = Math.atan2(ty - m.y, tx - m.x);
  m.speed = m.kind === "shooting" ? 380 + rnd() * 300 : 12 + rnd() * 24;
  m.size = m.kind === "shooting" ? 1 + rnd() * 0.9 : 2.2 + rnd() * 5.2;
  m.spin = (rnd() - 0.5) * 0.8;
  m.twinkle = rnd() * TAU;
  m.shape = m.kind === "shooting" ? [] : Array.from({ length: 6 + Math.floor(rnd() * 3) }, () => 0.64 + rnd() * 0.46);
  m.alive = true;
  m.wait = 0;
}

/** Advances every fragment by dt and respawns off-screen any that have left
 *  the window (shooting stars pause between passes). */
export function stepMeteors(meteors: Meteor[], dt: number, view: MeteorView, rnd: () => number): void {
  const k = Math.max(0.05, view.k);
  const out = EXIT_PX / k;
  for (const m of meteors) {
    if (!m.alive) {
      m.wait -= dt;
      if (m.wait <= 0) spawnMeteor(m, view, rnd);
      continue;
    }
    const v = m.speed * dt;
    m.x += Math.cos(m.dir) * v;
    m.y += Math.sin(m.dir) * v;
    if (m.x < view.x0 - out || m.x > view.x1 + out || m.y < view.y0 - out || m.y > view.y1 + out) {
      m.alive = false;
      if (m.kind === "shooting") m.wait = 4 + rnd() * 9;
      else spawnMeteor(m, view, rnd);
    }
  }
}

/** Screen-space fade near the viewport border so a fragment eases out as its
 *  trail reaches the edge instead of vanishing at full brightness. */
function edgeFade(x: number, y: number, w: number, h: number): number {
  return Math.max(0, Math.min(1, Math.min(x + EDGE_FADE_PX, w - x, y + EDGE_FADE_PX, h - y) / EDGE_FADE_PX));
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
  c.arc(x + Math.cos(m.dir + 0.9) * s * 0.3, y + Math.sin(m.dir + 0.9) * s * 0.3, Math.max(0.55, s * 0.24), 0, TAU);
  c.fill();
}

/** Draws the world-space debris over the star field. Purely decorative: never
 *  added to hit-testing, labels or slots. */
export function paintMeteors(
  c: CanvasRenderingContext2D, meteors: Meteor[], origin: Vec, k: number,
  w: number, h: number, colors: MeteorColors, t: number,
): void {
  c.save();
  c.lineCap = "round";
  for (const m of meteors) {
    if (!m.alive) continue;
    const x = origin.x + m.x * k, y = origin.y + m.y * k;
    if (x < -160 || x > w + 160 || y < -160 || y > h + 160) continue;
    const alpha = edgeFade(x, y, w, h);
    if (alpha <= 0.004) continue;
    const dx = Math.cos(m.dir), dy = Math.sin(m.dir);
    if (m.kind === "shooting") {
      const trail = Math.min(150, m.speed * 0.45 * k);
      const tx = x - dx * trail, ty = y - dy * trail;
      const head = Math.max(1, Math.min(2.6, m.size * k));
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
      const s = rockScreenSize(m.size, k);
      const trail = Math.min(s * 4.2, m.size * 2.8 * k);
      paintRock(c, m, x, y, x - dx * trail, y - dy * trail, s, alpha, colors, t);
    }
  }
  c.restore();
}

/** Unit vector of a meteor's travel, for tests and callers. */
export const meteorDirection = (m: Meteor): Vec => ({ x: Math.cos(m.dir), y: Math.sin(m.dir) });
