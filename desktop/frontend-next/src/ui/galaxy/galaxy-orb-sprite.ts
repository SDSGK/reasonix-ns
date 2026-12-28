// Cached glow / shaded-sphere / particle sprites for the galaxy canvas. Kept
// pure so the renderer reuses textures per colour and style instead of
// repainting gradients on every frame.
import { TAU, clamp, gauss, mix, mulberry32, rgba, trackAlpha, type MotionParticle, type TrackPoint, type Vec } from "./canvasMath";
import type { GalaxyDomain } from "./palette";

export const ORBIT_CORE = 150, ORBIT_GAP = 96;
const SPRITE_SIZE = 160;
const SPARK_SIZE = 40;
/** Canonical key-light direction baked into every sphere (upper-left). The
 *  renderer rotates the sprite continuously by (coreDirection - ORB_LIGHT_ANGLE)
 *  so lighting stays aligned with the core and rotation never snaps between
 *  quantised angle steps. */
export const ORB_LIGHT_ANGLE = -2.3;
export const ORB_STYLE_COUNT = 10;
export const ORB_STYLE_NAMES = ["bands", "craters", "continents", "spots", "ice", "swirl", "stripes", "luminous", "mottled", "aurora"] as const;

export interface OrbSpriteCaches {
  readonly glow: Map<string, HTMLCanvasElement>;
  readonly orb: Map<string, HTMLCanvasElement>;
  readonly spark: Map<string, HTMLCanvasElement>;
}

export function createOrbSpriteCaches(): OrbSpriteCaches {
  return { glow: new Map(), orb: new Map(), spark: new Map() };
}

export function clearOrbSpriteCaches(cache: OrbSpriteCaches) {
  cache.glow.clear(); cache.orb.clear(); cache.spark.clear();
}

/** Deterministic style per project id: 10 distinct surface/atmosphere families
 *  so 40+ planets never look like the same Moon/Neptune copy. */
export function orbStyleOf(id: string): number {
  let h = 2166136261;
  for (const ch of id + "|style") { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0) % ORB_STYLE_COUNT;
}

function seedOf(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function glowSprite(cache: OrbSpriteCaches, color: string, dark: boolean): HTMLCanvasElement {
  const key = `${color}|${dark ? "d" : "l"}`;
  const hit = cache.glow.get(key);
  if (hit) return hit;
  const S = SPRITE_SIZE, half = S / 2;
  const c = document.createElement("canvas"); c.width = S; c.height = S;
  const g = c.getContext("2d");
  if (g) {
    const grd = g.createRadialGradient(half, half, 0, half, half, half);
    grd.addColorStop(0, rgba(color, 0.44)); grd.addColorStop(0.2, rgba(color, 0.22));
    grd.addColorStop(0.46, rgba(color, 0.075)); grd.addColorStop(0.74, rgba(color, 0.02));
    grd.addColorStop(1, rgba(color, 0));
    g.fillStyle = grd; g.fillRect(0, 0, S, S);
  }
  cache.glow.set(key, c);
  if (cache.glow.size > 64) cache.glow.delete(cache.glow.keys().next().value || "");
  return c;
}

/** Compact 40×40 halo for motion particles (cheap to draw hundreds of times). */
export function sparkSprite(cache: OrbSpriteCaches, color: string, dark: boolean): HTMLCanvasElement {
  const key = `${color}|${dark ? "d" : "l"}`;
  const hit = cache.spark.get(key);
  if (hit) return hit;
  const S = SPARK_SIZE, half = S / 2;
  const c = document.createElement("canvas"); c.width = S; c.height = S;
  const g = c.getContext("2d");
  if (g) {
    const grd = g.createRadialGradient(half, half, 0, half, half, half);
    grd.addColorStop(0, rgba("#ffffff", dark ? 0.95 : 0.7));
    grd.addColorStop(0.2, rgba(color, dark ? 0.65 : 0.45));
    grd.addColorStop(0.6, rgba(color, dark ? 0.16 : 0.1));
    grd.addColorStop(1, rgba(color, 0));
    g.fillStyle = grd; g.fillRect(0, 0, S, S);
  }
  cache.spark.set(key, c);
  if (cache.spark.size > 64) cache.spark.delete(cache.spark.keys().next().value || "");
  return c;
}

/** Shaded sphere with a directional key light, dark night-side terminator and
 *  one of ten deterministic terrain/atmosphere styles. Lighting is baked once
 *  at ORB_LIGHT_ANGLE; the caller rotates the whole sprite continuously. */
export function orbSprite(cache: OrbSpriteCaches, color: string, dark: boolean, style = 0): HTMLCanvasElement {
  const s = ((style % ORB_STYLE_COUNT) + ORB_STYLE_COUNT) % ORB_STYLE_COUNT;
  const key = `${color}|${dark ? "d" : "l"}|${s}`;
  const hit = cache.orb.get(key);
  if (hit) return hit;
  const S = SPRITE_SIZE, cx = S / 2, cy = S / 2, R = S / 2 - 2;
  const lx = Math.cos(ORB_LIGHT_ANGLE), ly = Math.sin(ORB_LIGHT_ANGLE);
  const c = document.createElement("canvas"); c.width = S; c.height = S;
  const g = c.getContext("2d");
  if (g) {
    const nightCol = dark ? "#02030a" : "#1e2a46";
    const light = mix(color, "#ffffff", dark ? 0.72 : 0.68);
    const body = mix(color, "#ffffff", 0.26);
    const shade = mix(color, nightCol, dark ? 0.82 : 0.56);
    const deep = mix(color, nightCol, dark ? 0.94 : 0.74);
    g.save();
    g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.clip();
    // Key light sits on the lit hemisphere; the night side falls to near-black.
    const base = g.createRadialGradient(cx + lx * R * 0.46, cy + ly * R * 0.46, R * 0.04, cx - lx * R * 0.08, cy - ly * R * 0.08, R * 1.34);
    base.addColorStop(0, light);
    base.addColorStop(0.2, mix(color, "#ffffff", 0.44));
    base.addColorStop(0.46, body);
    base.addColorStop(0.72, color);
    base.addColorStop(0.9, shade);
    base.addColorStop(1, mix(shade, nightCol, 0.5));
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    // Terrain goes under the terminator so the night half hides it naturally.
    const rnd = mulberry32(seedOf(key));
    paintSurface(g, s, cx, cy, R, color, light, body, shade, deep, rnd, dark);
    // Terminator centred on the anti-light limb.
    const night = g.createRadialGradient(cx - lx * R * 0.86, cy - ly * R * 0.86, R * 0.02, cx - lx * R * 0.46, cy - ly * R * 0.46, R * 1.16);
    night.addColorStop(0, rgba(nightCol, dark ? 0.86 : 0.44));
    night.addColorStop(0.55, rgba(nightCol, dark ? 0.28 : 0.12));
    night.addColorStop(1, rgba(nightCol, 0));
    g.fillStyle = night; g.fillRect(0, 0, S, S);
    // Specular hotspot and a thin reflected-light crescent on the far limb.
    const hx = cx + lx * R * 0.5, hy = cy + ly * R * 0.5;
    const spec = g.createRadialGradient(hx, hy, 0, hx, hy, R * 0.44);
    spec.addColorStop(0, rgba("#ffffff", dark ? (s === 7 ? 1 : 0.92) : 0.7));
    spec.addColorStop(0.24, rgba("#ffffff", dark ? 0.38 : 0.26));
    spec.addColorStop(1, rgba("#ffffff", 0));
    g.fillStyle = spec; g.fillRect(0, 0, S, S);
    const rim = ORB_LIGHT_ANGLE + Math.PI;
    g.strokeStyle = rgba(mix(color, "#ffffff", 0.45), dark ? (s === 7 || s === 9 ? 0.55 : 0.34) : 0.24);
    g.lineWidth = R * (s === 7 ? 0.075 : 0.045);
    g.beginPath(); g.arc(cx, cy, R - g.lineWidth / 2, rim - 0.45 * Math.PI, rim + 0.45 * Math.PI); g.stroke();
    g.restore();
    const edge = g.createRadialGradient(cx, cy, R * 0.93, cx, cy, R + 2);
    edge.addColorStop(0, rgba(color, s === 7 ? 0.5 : 0.24)); edge.addColorStop(1, rgba(color, 0));
    g.fillStyle = edge; g.fillRect(0, 0, S, S);
  }
  cache.orb.set(key, c);
  if (cache.orb.size > 320) cache.orb.delete(cache.orb.keys().next().value || "");
  return c;
}

function paintSurface(
  g: CanvasRenderingContext2D, s: number, cx: number, cy: number, R: number,
  color: string, light: string, body: string, shade: string, deep: string,
  rnd: () => number, dark: boolean,
) {
  const A = dark ? 1 : 0.72, lx = Math.cos(ORB_LIGHT_ANGLE), ly = Math.sin(ORB_LIGHT_ANGLE);
  const blob = (bx: number, by: number, br: number, col: string, a: number) => {
    const grd = g.createRadialGradient(bx, by, 0, bx, by, br);
    grd.addColorStop(0, rgba(col, a));
    grd.addColorStop(0.6, rgba(col, a * 0.45));
    grd.addColorStop(1, rgba(col, 0));
    g.fillStyle = grd; g.fillRect(bx - br, by - br, br * 2, br * 2);
  };
  if (s === 0 || s === 6 || s === 9) {
    // Gas bands / fine striations / aurora cloud belts.
    const n = s === 6 ? 16 : s === 9 ? 8 : 7;
    for (let i = 0; i < n; i++) {
      const by = cy - R * 0.84 + (i / (n - 1)) * R * 1.68 + (rnd() - 0.5) * R * 0.06;
      const bh = R * (s === 6 ? 0.02 + rnd() * 0.035 : 0.045 + rnd() * 0.075);
      g.fillStyle = rgba(i % 2 ? mix(color, "#ffffff", 0.42) : shade, (dark ? 0.2 : 0.14) * A);
      g.beginPath(); g.ellipse(cx, by, R * 0.98, bh, (s === 6 ? -0.34 : -0.14), 0, TAU); g.fill();
    }
    if (s === 9) {
      for (const sign of [-1, 1]) {
        const py = cy + sign * R * 0.74;
        blob(cx, py, R * 0.52, mix(color, "#ffffff", 0.7), 0.34 * A);
        g.strokeStyle = rgba(mix(color, "#ffffff", 0.75), 0.45 * A); g.lineWidth = R * 0.035;
        g.beginPath(); g.ellipse(cx, py, R * 0.68, R * 0.14, 0, 0, TAU); g.stroke();
      }
    }
  } else if (s === 1 || s === 8) {
    // Cratered rock / patchy dusty basins.
    const n = s === 1 ? 12 : 15;
    for (let i = 0; i < n; i++) {
      const bx = cx + (rnd() - 0.5) * R * 1.55, by = cy + (rnd() - 0.5) * R * 1.55;
      const br = R * (s === 1 ? 0.07 + rnd() * 0.15 : 0.12 + rnd() * 0.26);
      if (s === 8) blob(bx, by, br, i % 2 ? deep : light, (dark ? 0.28 : 0.18) * A);
      else {
        g.fillStyle = rgba(shade, (dark ? 0.34 : 0.22) * A);
        g.beginPath(); g.arc(bx, by, br, 0, TAU); g.fill();
        g.strokeStyle = rgba(mix(color, "#ffffff", 0.5), (dark ? 0.24 : 0.16) * A);
        g.lineWidth = Math.max(0.8, br * 0.14);
        g.beginPath(); g.arc(bx + lx * br * 0.12, by + ly * br * 0.12, br, 0, TAU); g.stroke();
      }
    }
  } else if (s === 2 || s === 7) {
    // Ocean continents / luminous emissive cloud seas.
    for (let i = 0; i < 12; i++) {
      const bx = cx + (rnd() - 0.5) * R * 1.5, by = cy + (rnd() - 0.5) * R * 1.5;
      const br = R * (0.14 + rnd() * 0.26);
      const tint = i % 2 ? mix(color, "#ffffff", s === 7 ? 0.58 : 0.36) : (s === 7 ? body : deep);
      blob(bx, by, br, tint, (dark ? (s === 7 ? 0.38 : 0.26) : 0.18) * A);
    }
    for (const sign of [-1, 1]) blob(cx + sign * R * 0.12, cy + sign * R * 0.82, R * 0.4, light, 0.34 * A);
  } else if (s === 3) {
    // Storm spots with nested swirl eyes.
    for (let i = 0; i < 6; i++) {
      const bx = cx + (rnd() - 0.5) * R * 1.4, by = cy + (rnd() - 0.5) * R * 1.35;
      const rx = R * (0.14 + rnd() * 0.2), ry = rx * (0.5 + rnd() * 0.28);
      g.fillStyle = rgba(i % 2 ? light : deep, (dark ? 0.32 : 0.2) * A);
      g.beginPath(); g.ellipse(bx, by, rx, ry, -0.2, 0, TAU); g.fill();
      g.strokeStyle = rgba(mix(color, "#ffffff", 0.55), (dark ? 0.34 : 0.2) * A);
      g.lineWidth = Math.max(0.8, ry * 0.14);
      g.beginPath(); g.ellipse(bx, by, rx * 0.68, ry * 0.68, -0.2, 0, TAU); g.stroke();
    }
  } else if (s === 4) {
    // Ice world: bright caps and angular fracture lines.
    for (const sign of [-1, 1]) blob(cx, cy + sign * R * 0.85, R * 0.58, light, 0.46 * A);
    g.strokeStyle = rgba(mix(color, "#ffffff", 0.65), (dark ? 0.34 : 0.24) * A);
    g.lineWidth = Math.max(0.9, R * 0.022);
    for (let i = 0; i < 9; i++) {
      let x = cx + (rnd() - 0.5) * R * 1.4, y = cy + (rnd() - 0.5) * R * 1.4;
      g.beginPath(); g.moveTo(x, y);
      for (let j = 0; j < 3; j++) {
        x += (rnd() - 0.5) * R * 0.45; y += (rnd() - 0.5) * R * 0.45;
        g.lineTo(x, y);
      }
      g.stroke();
    }
  } else {
    // Swirl / nebula vortex: concentric winding cloud arms.
    for (let arm = 0; arm < 4; arm++) {
      g.strokeStyle = rgba(arm % 2 ? light : deep, (dark ? 0.3 : 0.18) * A);
      g.lineWidth = R * (0.08 + rnd() * 0.06);
      g.beginPath();
      for (let j = 0; j <= 18; j++) {
        const u = j / 18, th = arm * Math.PI * 0.5 + u * 2.4, rr = R * (0.08 + u * 0.85);
        const x = cx + Math.cos(th) * rr, y = cy + Math.sin(th) * rr;
        if (j === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    }
    blob(cx, cy, R * 0.34, light, 0.32 * A);
  }
}

/** 60-second world-space movement trace, bucketed into a few age bands so 40+
 *  planets cost only a handful of strokes each instead of one per point. */
export function paintTrack(
  g: CanvasRenderingContext2D, track: readonly TrackPoint[], now: number,
  color: string, screen: (v: Vec) => Vec, k: number, dark: boolean,
) {
  if (track.length < 2) return;
  g.save();
  g.globalCompositeOperation = dark ? "lighter" : "source-over";
  g.lineCap = "round"; g.lineJoin = "round";
  let band = -1, prev: Vec | null = null;
  const bandAlpha = [0.55, 0.36, 0.2, 0.08];
  for (let i = 0; i < track.length; i++) {
    const p = track[i], age = now - p.t;
    if (age < 0 || age >= 60) { prev = null; continue; }
    const b = Math.min(3, Math.floor(age / 15));
    const q = screen(p);
    if (b !== band || !prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 160) {
      if (band >= 0) g.stroke();
      band = b;
      const a = trackAlpha(age, p.w) * bandAlpha[b] * (dark ? 0.9 : 0.55);
      g.strokeStyle = rgba(color, Math.min(0.65, a));
      g.lineWidth = Math.max(0.5, (1.1 + p.w * 0.25) * k);
      g.beginPath();
      const start = prev ?? p;
      const s = screen(start);
      g.moveTo(s.x, s.y);
    }
    g.lineTo(q.x, q.y);
    prev = p;
  }
  if (band >= 0) g.stroke();
  g.restore();
}

/** Particle trail: decaying, drifting sparks distinct from the 60s track. */
export function paintParticles(
  g: CanvasRenderingContext2D, parts: readonly MotionParticle[],
  caches: OrbSpriteCaches, dark: boolean, screen: (v: Vec) => Vec, k: number,
) {
  if (!parts.length) return;
  g.save();
  g.globalCompositeOperation = dark ? "lighter" : "source-over";
  for (const p of parts) {
    const u = p.age / p.life, a = Math.pow(1 - u, 1.5) * (dark ? 0.85 : 0.6);
    if (a <= 0.01) continue;
    const q = screen(p), size = Math.max(0.5, p.size * (1 - u * 0.55) * Math.max(0.6, k));
    const halo = sparkSprite(caches, p.color, dark);
    g.globalAlpha = a * 0.65;
    g.drawImage(halo, q.x - size * 3.2, q.y - size * 3.2, size * 6.4, size * 6.4);
    g.globalAlpha = a;
    g.fillStyle = p.spark ? "#ffffff" : mix(p.color, "#ffffff", 0.35);
    g.beginPath(); g.arc(q.x, q.y, size * 0.48, 0, TAU); g.fill();
  }
  g.restore();
}

/** Optional tilted planetary rings for the ringed surface styles. */
export function paintRing(
  g: CanvasRenderingContext2D, x: number, y: number, r: number,
  color: string, tilt: number, dark: boolean, alpha: number,
) {
  g.save();
  g.translate(x, y); g.rotate(tilt);
  g.globalCompositeOperation = dark ? "lighter" : "source-over";
  g.globalAlpha = alpha * (dark ? 0.11 : 0.08);
  g.strokeStyle = mix(color, "#ffffff", 0.35);
  for (const [rx, ry, lw] of [[1.85, 0.56, 0.09], [2.15, 0.66, 0.055], [2.48, 0.76, 0.04]]) {
    g.lineWidth = Math.max(0.6, r * lw);
    g.beginPath(); g.ellipse(0, 0, r * rx, r * ry, 0, 0, TAU); g.stroke();
  }
  g.restore();
}

export function paintAura(
  g: CanvasRenderingContext2D, x: number, y: number, r: number,
  color: string, t: number, phase: number, dark: boolean, alpha: number,
) {
  const breath = 0.5 + 0.5 * Math.sin(t * 1.8 + phase);
  const reach = r * (1.7 + 0.45 * breath);
  g.save();
  if (dark) g.globalCompositeOperation = "lighter";
  const glow = g.createRadialGradient(x, y, r * 0.55, x, y, reach);
  glow.addColorStop(0, rgba(color, 0));
  glow.addColorStop(0.45, rgba(color, (dark ? 0.24 : 0.16) * (0.6 + 0.4 * breath) * alpha));
  glow.addColorStop(1, rgba(color, 0));
  g.globalAlpha = 1;
  g.fillStyle = glow;
  g.beginPath(); g.arc(x, y, reach, 0, TAU); g.fill();
  if (dark) {
    for (let i = 0; i < 6; i++) {
      const a = t * 0.55 + phase + (i / 6) * TAU;
      const rr = r * (1.25 + 0.35 * ((i * 7 + phase) % 1));
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr * 0.72;
      g.globalAlpha = alpha * (0.22 + 0.4 * breath);
      g.fillStyle = mix(color, "#ffffff", 0.4);
      g.beginPath(); g.arc(px, py, Math.max(0.7, r * 0.07), 0, TAU); g.fill();
    }
  }
  g.restore();
}

/** Bake one 512×512 nebula/haze texture per domain: soft core glow, layered
 *  light fog, arms/ring dust and a scatter of faint stars. */
export function bakeDomainHaze(
  which: "home" | "orbit", port: number, R: number, rings: number,
  dark: boolean, arm: string, dust: string, D: GalaxyDomain,
): HTMLCanvasElement {
  const S = 512, half = S / 2, boost = dark ? 1 : 1.5;
  const c = document.createElement("canvas"); c.width = S; c.height = S;
  const g = c.getContext("2d");
  if (g) {
    g.globalCompositeOperation = dark ? "lighter" : "source-over";
    const aura = g.createRadialGradient(half, half, 0, half, half, half * 0.98);
    aura.addColorStop(0, rgba(D.tint, (dark ? 0.24 : 0.1) * boost));
    aura.addColorStop(0.55, rgba(D.tint, (dark ? 0.09 : 0.04) * boost));
    aura.addColorStop(1, rgba(D.tint, 0));
    g.fillStyle = aura; g.fillRect(0, 0, S, S);
    if (D.style === "dust") {
      g.globalCompositeOperation = "destination-out";
      for (let i = 0; i < 5; i++) {
        g.strokeStyle = rgba("#000000", 0.16 + i * 0.02); g.lineWidth = S * (0.02 + (i % 3) * 0.014);
        g.beginPath();
        for (let j = 0; j <= 24; j++) {
          const th = -0.4 + i * 0.42 + j * 0.11, rr = half * (0.14 + j * 0.028);
          const x = half + Math.cos(th) * rr, y = half + Math.sin(th) * rr * 0.7;
          if (j === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
      }
    }
    g.globalCompositeOperation = "lighter";
    const coreCol = dark ? D.core : mix(D.core, arm, 0.35);
    const outerCol = dark ? D.outer : mix(D.outer, dust, 0.45);
    const coreA = (dark ? 0.5 : 0.26) * boost;
    for (const off of D.style === "binary" ? [-0.075, 0.075] : [0]) {
      const x = half + off * half, rad = half * D.coreR * (D.style === "binary" ? 0.72 : 1);
      const core = g.createRadialGradient(x, half, 0, x, half, rad);
      core.addColorStop(0, rgba(mix(coreCol, "#ffffff", 0.55), coreA));
      core.addColorStop(0.25, rgba(coreCol, coreA * 0.48));
      core.addColorStop(1, rgba(coreCol, 0));
      g.fillStyle = core; g.fillRect(0, 0, S, S);
    }
    if (D.style === "wide") {
      const halo = g.createRadialGradient(half, half, 0, half, half, half * 0.66);
      halo.addColorStop(0, rgba("#8fc8ff", 0.14 * boost)); halo.addColorStop(1, rgba("#8fc8ff", 0));
      g.fillStyle = halo; g.fillRect(0, 0, S, S);
    } else if (D.style === "ring") {
      const band = g.createRadialGradient(half, half, 0, half, half, half * 0.92);
      band.addColorStop(0, rgba(coreCol, 0.2 * boost)); band.addColorStop(0.6, rgba(outerCol, 0.09 * boost)); band.addColorStop(1, rgba(outerCol, 0));
      g.fillStyle = band; g.fillRect(0, 0, S, S);
    }
    const rnd = mulberry32(9109 + port * 7919 + (which === "orbit" ? 31337 : 0) + D.arms * 101);
    const dot = (x: number, y: number, size: number, col: string, a: number) => {
      g.fillStyle = rgba(col, a * boost);
      g.beginPath(); g.arc(x, y, size, 0, TAU); g.fill();
    };
    if (D.style === "ring") {
      for (let ring = 0; ring < Math.max(1, rings); ring++) {
        const rr = (ORBIT_CORE + ORBIT_GAP * ring) / R;
        for (let i = 0; i < 260 * D.density; i++) {
          if (rnd() < 0.34) continue;
          const th = rnd() * TAU, r = rr + gauss(rnd) * 0.016 + Math.sin(th * 3 + ring) * 0.01;
          dot(half + Math.cos(th) * r * half, half + Math.sin(th) * r * half, 0.5 + rnd() * 1.2,
            i % 5 === 0 ? coreCol : outerCol, (0.04 + rnd() * 0.13) * (0.6 + 0.4 * Math.sin(th * 2 + ring)));
        }
      }
    } else {
      const n = Math.round((1500 + R * 2.2) * D.density);
      for (let i = 0; i < n; i++) {
        const u = Math.pow(rnd(), 0.72);
        let th: number;
        if (D.style === "binary") {
          const a = i % 2;
          th = a * Math.PI + (a ? -D.twist : D.twist) * u + gauss(rnd) * (0.08 + 0.16 * u);
        } else if (D.style === "dust") {
          th = rnd() * TAU + Math.sin(u * 7) * 0.4;
          if (Math.abs(Math.sin(th * 2 + u * 5)) < 0.24) continue;
        } else {
          const a = i % D.arms, wide = D.style === "wide";
          th = (a * TAU) / D.arms + D.twist * u + gauss(rnd) * (wide ? 0.26 : 0.1) * (0.6 + u);
        }
        const r = (0.07 + 0.9 * u) * D.spread;
        dot(half + Math.cos(th) * r * half, half + Math.sin(th) * r * half, 0.55 + rnd() * 1.6,
          mix(coreCol, outerCol, clamp(u * 1.5, 0, 1)), (0.025 + rnd() * 0.1) * (1 - 0.55 * u));
      }
    }
    for (let i = 0; i < 320; i++) {
      const r = Math.sqrt(rnd()) * 0.96, th = rnd() * TAU;
      dot(half + Math.cos(th) * r * half, half + Math.sin(th) * r * half, 0.45 + rnd() * 1.1, dust, 0.025 + rnd() * 0.055);
    }
  }
  return c;
}
