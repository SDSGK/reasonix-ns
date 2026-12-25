// Pure canvas colour/random/motion helpers shared by the galaxy renderer.
export interface Vec { x: number; y: number }
export const TAU = Math.PI * 2;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const rgb = (color: string): [number, number, number] => {
  const s = color.trim();
  // Accept rgb()/rgba() as well as hex, because mix() returns rgb(...) and its
  // output is fed straight back through rgba()/mix() in the galaxy painter.
  const fn = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3])];
  const h = s.replace("#", "");
  const n = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const v = parseInt(n, 16);
  if (!Number.isFinite(v)) return [255, 255, 255];
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};

export const rgba = (color: string, a: number) => {
  const [r, g, b] = rgb(color);
  return `rgba(${r},${g},${b},${a})`;
};

export const mix = (a: string, b: string, t: number) => {
  const [r1, g1, b1] = rgb(a), [r2, g2, b2] = rgb(b);
  return `rgb(${Math.round(r1 + (r2 - r1) * t)},${Math.round(g1 + (g2 - g1) * t)},${Math.round(b1 + (b2 - b1) * t)})`;
};

/** HSL representation: hue in degrees [0,360), saturation/lightness in [0,1]. */
export const hslOf = (color: string): [number, number, number] => {
  const [r0, g0, b0] = rgb(color);
  const r = r0 / 255, g = g0 / 255, b = b0 / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (d < 1e-9) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
};

export const hslColor = (h: number, s: number, l: number): string => {
  const hh = ((h % 360) + 360) % 360 / 60, c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((hh % 2) - 1)), m = l - c / 2;
  const [r, g, b] = hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x]
    : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x];
  return `rgb(${Math.round((r + m) * 255)},${Math.round((g + m) * 255)},${Math.round((b + m) * 255)})`;
};

/** Pull a planet colour into its own galaxy's colour family while keeping the
 *  category's brightness/personality and a small deterministic hue variation. */
export const harmonizeHue = (color: string, target: string, amount: number, hueJitterDeg: number): string => {
  const [hs, ss, ls] = hslOf(color), [ht, st, lt] = hslOf(target);
  const delta = ((hs - ht + 540) % 360) - 180;
  const h = ht + delta * (1 - amount) + hueJitterDeg;
  const s = Math.max(0.22, Math.min(0.92, ss + (st - ss) * amount * 0.6));
  const l = Math.max(0.34, Math.min(0.82, ls * 0.62 + lt * 0.38 + Math.abs(hueJitterDeg) * 0.004));
  return hslColor(h, s, l);
};

export const mulberry32 = (seed: number) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export const gauss = (rnd: () => number) => (rnd() + rnd() + rnd() + rnd() - 2) * 0.5;

/** Ratio between a star's base radius and its visible sphere radius on screen. */
export const ORB_SCALE = 1.28;
/** Floor so a planet stays legible (never a pixel dot) when zoomed far out. */
export const ORB_MIN_PX = 2.5;

/** Screen-space radius of the visible sphere, shared by drawing, hit-testing,
 *  decor rings and label placement so enlarged planets never get covered. */
export const starOrbRadius = (radius: number, k: number): number =>
  Math.max(ORB_MIN_PX, radius * ORB_SCALE * k);

/** A moon's body radius is 0.45x its host planet's (0.4–0.5x range). */
export const SATELLITE_RADIUS_RATIO = 0.45;
/** Clearance in world units between the host and moon spheres. */
export const SATELLITE_GAP = 8;

export const satelliteRadius = (hostRadius: number): number =>
  Math.max(7, Math.min(24, hostRadius * SATELLITE_RADIUS_RATIO));

/** World-space centre of a satellite on a close circular orbit around its host.
 *  Because it is expressed relative to the host's live position, the moon
 *  follows the host through launch/recall flights automatically. */
export function satelliteOrbit(
  host: { x: number; y: number; radius: number },
  moon: { index: number; count: number; seed: number },
  time: number,
): { x: number; y: number } {
  const satR = satelliteRadius(host.radius);
  const r = (host.radius + satR) * ORB_SCALE + SATELLITE_GAP;
  const base = moon.count <= 1
    ? moon.seed * TAU
    : ((moon.index + 0.5) / moon.count) * TAU + (moon.seed - 0.5) * 0.3;
  const angle = base + time * (0.42 / Math.sqrt(r / 35));
  return { x: host.x + Math.cos(angle) * r, y: host.y + Math.sin(angle) * r };
}

/** Hard upper bound on a home galaxy's slow sway (30 degrees). */
export const SWAY_MAX_ANGLE = Math.PI / 6;
/** Actual tangential amplitude in radians (~2.3°), well inside the 30° cap. */
export const SWAY_AMP = 0.04;
/** Extra clearance added to the base compass distance so even two adjacent
 *  home galaxies swaying toward each other keep >= 420 world units of gap. */
export const SWAY_CLEAR_MARGIN = 140;

/** Deterministic, zero-mean slow sway around each home's base direction.
 *  Periods are 60–120 s and phases differ per port, so the top region drifts
 *  gently left/right without ever changing slot geometry or hit coordinates. */
export function homeSway(port: number, time: number, reduced = false): number {
  if (reduced) return 0;
  const p = ((port % 4) + 4) % 4;
  const period = 72 + p * 14;
  const phase = p * 1.73 + 0.4;
  const a = Math.sin((time / period) * TAU + phase) * SWAY_AMP;
  const b = Math.sin((time / (period * 1.9)) * TAU + phase * 2.1) * SWAY_AMP * 0.25;
  return Math.max(-SWAY_MAX_ANGLE, Math.min(SWAY_MAX_ANGLE, a + b));
}

/** One minute of slowly fading world-space movement history. */
export const TRACK_LIFE = 60;
export const TRACK_MAX_POINTS = 120;
export const TRACK_GLOBAL_MAX = TRACK_MAX_POINTS * 60;
export const PARTICLE_GLOBAL_MAX = 480;
export interface TrackPoint { x: number; y: number; t: number; w: number }
export interface MotionParticle { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; color: string; spark: boolean }

/** Old track segments fade out smoothly over 60 seconds; `w` boosts flight
 *  trails over the faint idle revolution trace. */
export const trackAlpha = (age: number, weight: number): number => {
  if (age < 0 || age >= TRACK_LIFE) return 0;
  return Math.pow(1 - age / TRACK_LIFE, 1.35) * weight;
};

/** Append a world-space track point while keeping the per-star and global caps;
 *  returns the updated global point count. */
export function appendTrack(
  track: TrackPoint[], x: number, y: number, t: number, weight: number,
  total: number, max = TRACK_MAX_POINTS,
): number {
  const before = track.length;
  track.push({ x, y, t, w: weight });
  while (track.length > max || (track.length > 1 && total - before + track.length > TRACK_GLOBAL_MAX) || (track.length > 1 && t - track[0].t > TRACK_LIFE)) {
    track.shift();
  }
  return total - before + track.length;
}

/** Advance particles in place; returns true while any particle is alive. */
export function stepParticles(parts: MotionParticle[], dt: number, keep: (p: MotionParticle) => boolean): boolean {
  let n = 0;
  for (const p of parts) {
    p.age += dt;
    if (p.age >= p.life || !keep(p)) continue;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= 0.96; p.vy *= 0.96;
    parts[n++] = p;
  }
  parts.length = n;
  return n > 0;
}
