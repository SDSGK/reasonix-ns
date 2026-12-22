// Canvas 2D galaxy renderer. The drawing pipeline follows project-console's
// galaxy engine (backdrop bake, dust field, glow/orb/haze sprites, star decor)
// while keeping this component's own camera, flight, hit-testing and ref API.
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { listenAction } from "../listen";
import type { GalaxyProject } from "./types";
import { gauss, mix, mulberry32, rgba } from "./canvasMath";

export interface GalaxyCanvasHandle {
  zoomBy: (factor: number) => void;
  resetView: () => void;
  focus: (id: string) => void;
  zoomLevel: () => number;
}

export interface GalaxyCanvasProps {
  projects: GalaxyProject[];
  selectedId?: string | null;
  highlightIds?: string[] | null;
  theme?: "nebula" | "mint" | "sunset";
  reducedMotion?: boolean;
  onSelect?: (id: string | null) => void;
  onOpenDetail?: (id: string) => void;
  onQuick?: (id: string) => void;
  onHover?: (id: string | null) => void;
  onView?: (zoom: number) => void;
}

interface Vec { x: number; y: number }
interface Palette {
  bg0: string; bg1: string; bg2: string; dust: string; arm: string;
  orbit: string; text: string; dim: string; accent: string;
  good: string; warn: string; bad: string;
  boot: string; tomcat: string; web: string; webroot: string; other: string;
  nebula: [string, string, string];
}

const TAU = Math.PI * 2;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 6;
const HOME_MIN = 260;
const HOME_MAX = 640;
const GROWTH = 700;
const ORBIT_CORE = 104;
const ORBIT_GAP = 72;
const ORBIT_FIRST = 6;
const ORBIT_STEP = 4;
const GLOW_MAX_PX = 84;
const WEB_STAR = "#4d9fec";
const WEBROOT_STAR = "#d9a24a";
const FONT = 'Inter var, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';

const BASE: Record<"nebula" | "mint" | "sunset", { dark: Palette; light: Palette }> = {
  nebula: {
    dark: { bg0: "#05070f", bg1: "#0a0e1c", bg2: "#121830", dust: "#7f93bd", arm: "#3e5787", orbit: "#4cbf8a", text: "#eef0f6", dim: "#98a0b8", accent: "#c99b4e", good: "#7fd9a6", warn: "#f0c05a", bad: "#f07c70", boot: "#4a86c0", tomcat: "#c07e3c", web: WEB_STAR, webroot: WEBROOT_STAR, other: "#8778c4", nebula: ["#2e2252", "#1a365c", "#462040"] },
    light: { bg0: "#f2f5fb", bg1: "#e4eaf6", bg2: "#d5def0", dust: "#6c81ae", arm: "#849bc4", orbit: "#1baf7a", text: "#232838", dim: "#6a7086", accent: "#8a5300", good: "#1baf7a", warn: "#a86a10", bad: "#c04a3a", boot: "#2a78d6", tomcat: "#d95926", web: "#2a78d6", webroot: "#a87820", other: "#6f5fc0", nebula: ["#c6b8ea", "#b6d2f0", "#f0c0d8"] },
  },
  mint: {
    dark: { bg0: "#040c0a", bg1: "#091713", bg2: "#0f241e", dust: "#6d9a8a", arm: "#2f6b5c", orbit: "#57b892", text: "#e6f0ea", dim: "#92a9a0", accent: "#a8b96e", good: "#7fd9a6", warn: "#e8c978", bad: "#ee8278", boot: "#438f9c", tomcat: "#b87e44", web: WEB_STAR, webroot: WEBROOT_STAR, other: "#77a68f", nebula: ["#17485a", "#205a46", "#3d5a2a"] },
    light: { bg0: "#eef7f2", bg1: "#dfefe6", bg2: "#cde7d9", dust: "#5f947f", arm: "#7dae9b", orbit: "#158f68", text: "#26332d", dim: "#5d7068", accent: "#4d7020", good: "#158f68", warn: "#8a6810", bad: "#b04a3a", boot: "#227f9a", tomcat: "#b85a20", web: "#2a78d6", webroot: "#a87820", other: "#3d9878", nebula: ["#a8dcc8", "#bce8d8", "#d4e8a8"] },
  },
  sunset: {
    dark: { bg0: "#0e080c", bg1: "#1a0f17", bg2: "#28131c", dust: "#a87f79", arm: "#7d4751", orbit: "#c68c44", text: "#f4ebe7", dim: "#b09a9a", accent: "#c99c4c", good: "#8fd0a0", warn: "#f2b848", bad: "#f07868", boot: "#a05f6c", tomcat: "#b87a3c", web: WEB_STAR, webroot: WEBROOT_STAR, other: "#90689a", nebula: ["#5a2446", "#783830", "#462e66"] },
    light: { bg0: "#fdf3ec", bg1: "#f8e4da", bg2: "#f0d6c8", dust: "#b07c76", arm: "#c89494", orbit: "#c07018", text: "#372924", dim: "#7a6660", accent: "#8a5000", good: "#217f50", warn: "#9a6810", bad: "#b04030", boot: "#c05a70", tomcat: "#c06420", web: "#2a78d6", webroot: "#a87820", other: "#9060a0", nebula: ["#f0c0c0", "#f2d4a8", "#dcc0ea"] },
  },
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const hash = (id: string, salt: string) => {
  let h = 2166136261;
  for (const ch of id + salt) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
};
const isOrbit = (s: string) => s === "running" || s === "starting";

// A project the scanner could not classify is drawn as a plain asteroid:
// no glow, no name, a smaller body. It stays selectable so the person can
// still configure it by hand in the galaxy. Known types (including the
// composite front/back/client kinds) keep the full star treatment.
const isUnrecognized = (type: string): boolean => {
  const t = String(type ?? "").toLowerCase();
  return t === "" || t === "unknown";
};

interface Star {
  id: string; name: string; state: string; group: string; type: string; uses: number; score: number;
  color: "boot" | "tomcat" | "web" | "webroot" | "other";
  unrecognized: boolean;
  radius: number; heat: number; arm: number; u: number; jitterA: number; jitterR: number; avoid: number;
  ring: number; perRing: number; phase: number; seq: number; target: "home" | "orbit";
  enabled: boolean;
  pos: Vec; from: Vec; ctrl: Vec; dest: Vec; ft: number; fdur: number; flying: boolean;
  trail: Vec[]; flash: number; appear: number;
}
interface Wave { x: number; y: number; t: number; dur: number; r: number; color: string }
interface Layout { home: Vec; orbit: Vec; homeR: number; orbitR: number; arms: number; twist: number; squash: number; orbitTilt: number; homeTilt: number; portrait: boolean }
interface Bounds { cx: number; cy: number; w: number; h: number }
interface Dust { x: number; y: number; r: number; a: number; sp: number; ph: number }

function paletteOf(theme: string, dark: boolean): Palette {
  const key = theme === "mint" || theme === "sunset" ? theme : "nebula";
  const base = BASE[key][dark ? "dark" : "light"];
  if (typeof window === "undefined") return base;
  const css = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => (css.getPropertyValue(name).trim() || fallback);
  return {
    ...base,
    text: read("--text", base.text), dim: read("--muted", base.dim),
    accent: read("--accent", base.accent), good: read("--ok", base.good),
    warn: read("--warn", base.warn), bad: read("--err", base.bad),
    boot: read("--cat-1", base.boot), tomcat: read("--cat-2", base.tomcat),
    web: read("--cat-3", base.web), webroot: read("--cat-4", base.webroot),
    other: read("--cat-5", base.other),
  };
}

function layoutOf(stars: Star[], portrait: boolean): Layout {
  const total = stars.reduce((s, p) => s + p.uses, 0);
  const homeR = HOME_MIN + (HOME_MAX - HOME_MIN) * (1 - Math.exp(-total / GROWTH));
  // Size the orbit for ALL projects, not just the ones currently running.
  // Basing it on the live running count made a launch/recall grow the orbit →
  // move both galaxy centers → change bounds → shift the whole camera, which
  // read as the background shuddering. The project set is stable across a
  // launch, so the geometry is now stable too; running stars still fly out to
  // the (pre-sized) rings.
  let rings = 0;
  for (let cap = 0; cap < stars.length; rings++) cap += ORBIT_FIRST + ORBIT_STEP * rings;
  const orbitR = Math.max(110, ORBIT_CORE + ORBIT_GAP * rings + 38);
  if (portrait) return { home: { x: 0, y: 300 }, orbit: { x: 0, y: -330 }, homeR, orbitR, arms: 2, twist: 2.6, squash: 0.78, homeTilt: -0.32, orbitTilt: 0.38, portrait };
  const span = homeR + orbitR + 300;
  return { home: { x: -span / 2 + homeR, y: 80 }, orbit: { x: span / 2 - orbitR, y: -90 }, homeR, orbitR, arms: 2, twist: 2.6, squash: 0.78, homeTilt: -0.32, orbitTilt: 0.38, portrait };
}

function boundsOf(L: Layout): Bounds {
  const hw = L.homeR * 1.02, hh = L.homeR * L.squash * 1.06;
  const ow = L.orbitR * 1.06, oh = L.orbitR * 0.86 * 1.06;
  const x0 = Math.min(L.home.x - hw, L.orbit.x - ow), x1 = Math.max(L.home.x + hw, L.orbit.x + ow);
  const y0 = Math.min(L.home.y - hh, L.orbit.y - oh), y1 = Math.max(L.home.y + hh, L.orbit.y + oh) + 56;
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}

/** A deep copy so the displayed layout can ease toward the target layout
 *  without mutating it. Launching/recalling a project changes the target
 *  layout (orbit ring count → radius → both galaxy centers → bounds); easing
 *  the displayed copy keeps the whole background from jumping. */
function cloneLayout(L: Layout): Layout {
  return { ...L, home: { ...L.home }, orbit: { ...L.orbit } };
}

class Engine {
  private stars = new Map<string, Star>();
  private order: Star[] = [];
  private waves: Wave[] = [];
  private layout: Layout = layoutOf([], false);
  private layoutView: Layout = cloneLayout(this.layout);
  private bounds: Bounds = boundsOf(this.layout);
  private boundsView: Bounds = boundsOf(this.layoutView);
  private layoutInit = false;
  private time = 0;
  private zoom = 1;
  private zoomGoal = 1;
  private panX = 0;
  private panY = 0;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private last = 0;
  private raf = 0;
  private alive = true;
  private drag: { id: number; x: number; y: number; px: number; py: number; moved: boolean } | null = null;
  private palette: Palette;
  private dark = true;
  private reduced = false;
  private selected: string | null = null;
  private highlight: Set<string> | null = null;
  private dust: Dust[] = [];
  // Pointer trail: short-lived glints left behind by the cursor, like a
  // falling-star wake. Screen-space so they track the pointer exactly.
  private pointerTrail: { x: number; y: number; age: number; life: number; size: number }[] = [];
  private lastTrailAt = 0;
  private seq = 0;
  private lastView = -1;
  // Sprite / backdrop caches (the visual weight of the original engine).
  private backdrop: HTMLCanvasElement | null = null;
  private backdropKey = "";
  private sprites = new Map<string, HTMLCanvasElement>();
  private orbs = new Map<string, HTMLCanvasElement>();
  private haze = new Map<string, HTMLCanvasElement>();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly ctx: CanvasRenderingContext2D,
    private readonly props: GalaxyCanvasProps,
    dark: boolean,
  ) {
    this.dark = dark;
    this.palette = paletteOf(props.theme ?? "nebula", dark);
    this.seedDust();
    this.resize();
    this.invalidate();
  }

  private clearCaches() {
    this.backdrop = null; this.backdropKey = "";
    this.sprites.clear(); this.orbs.clear(); this.haze.clear();
  }

  setPalette(theme: string | undefined, dark: boolean) {
    if (dark !== this.dark) this.clearCaches();
    this.dark = dark;
    this.palette = paletteOf(theme ?? "nebula", dark);
    this.invalidate();
  }
  setReduced(v: boolean) { this.reduced = v; if (v) { this.zoomGoal = this.zoom; this.invalidate(); } }
  setSelected(id: string | null) { this.selected = id; this.invalidate(); }
  setHighlight(ids: string[] | null | undefined) {
    this.highlight = ids && ids.length ? new Set(ids) : null;
    this.invalidate();
  }
  setProjects(projects: GalaxyProject[]) {
    const seen = new Set<string>();
    const fresh: Star[] = [];
    const pendingFlights: [Star, "home" | "orbit"][] = [];
    for (const p of projects) {
      const state = p.status?.state ?? "stopped";
      const uses = p.usage?.count ?? 0;
      const score = p.usage?.score ?? 0;
      const target: "home" | "orbit" = isOrbit(state) ? "orbit" : "home";
      let s = this.stars.get(p.id);
      if (!s) {
        s = {
          id: p.id, name: p.name, state, group: p.group ?? "", type: p.type ?? "", uses, score,
          color: "other", unrecognized: isUnrecognized(p.type), radius: 4, heat: 0.5, arm: 0, u: 0.5, jitterA: 0, jitterR: 0, avoid: 0,
          ring: 0, perRing: ORBIT_FIRST, phase: 0, seq: 0, target, enabled: p.enabled !== false,
          pos: { x: 0, y: 0 }, from: { x: 0, y: 0 }, ctrl: { x: 0, y: 0 }, dest: { x: 0, y: 0 },
          ft: 0, fdur: 1, flying: false, trail: [], flash: 0, appear: 0,
        };
        this.stars.set(p.id, s);
        fresh.push(s);
      }
      s.state = state; s.name = p.name; s.group = p.group ?? ""; s.type = p.type ?? "";
      s.uses = uses; s.score = score; s.enabled = p.enabled !== false;
      s.unrecognized = isUnrecognized(p.type);
      const kind = String(p.flavor || p.type || "").toLowerCase();
      const type = String(p.type ?? "").toLowerCase();
      s.color = kind === "backend" || kind === "boot" || kind === "tomcat" ? "boot"
        : kind === "frontend" || kind === "uniapp" || type === "web" ? "web"
        : type === "webroot" ? "webroot" : "other";
      // Unrecognised projects are drawn as small asteroids: a smaller body,
      // no glow, no label. They remain clickable so the person can still open
      // their detail page and configure them by hand.
      s.radius = s.unrecognized
        ? clamp(1.8 + 0.7 * Math.log2(1 + uses), 1.8, 4.2)
        : clamp(3 + 1.2 * Math.log2(1 + uses), 3, 9.2);
      s.heat = clamp(0.4 + score / 14, 0.4, 1);
      s.jitterA = (hash(p.id, "a") - 0.5) * 0.66;
      s.jitterR = (hash(p.id, "r") - 0.5) * 0.20;
      if (s.target !== target) {
        if (target === "orbit") s.seq = ++this.seq; else s.seq = 0;
        pendingFlights.push([s, target]);
      }
      seen.add(p.id);
    }
    for (const id of [...this.stars.keys()]) if (!seen.has(id)) this.stars.delete(id);
    const groups = new Map<string, Star[]>();
    for (const s of this.stars.values()) {
      if (!groups.has(s.group)) groups.set(s.group, []);
      groups.get(s.group)!.push(s);
    }
    const sorted = [...groups.entries()].sort((a, b) =>
      b[1].reduce((n, s) => n + s.score, 0) - a[1].reduce((n, s) => n + s.score, 0) || a[0].localeCompare(b[0]));
    const armOf = new Map(sorted.map(([g], i) => [g, i]));
    for (const [, list] of sorted) {
      const rank = [...list].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
      rank.forEach((s, i) => { s.arm = armOf.get(s.group) ?? 0; s.u = (i + 0.6) / rank.length; });
    }
    this.layout = layoutOf([...this.stars.values()], this.w / this.h < 0.85);
    this.bounds = boundsOf(this.layout);
    // First paint snaps to the target; later relayouts (launch/recall changing
    // the ring count) ease the displayed copy in frame() so the background
    // never jumps. Keep layoutView on its current values here.
    if (!this.layoutInit) {
      this.layoutView = cloneLayout(this.layout);
      this.boundsView = boundsOf(this.layoutView);
      this.layoutInit = true;
    }
    const orbit = [...this.stars.values()].filter((s) => s.target === "orbit").sort((a, b) => a.seq - b.seq);
    let j = 0;
    for (let ring = 0; j < orbit.length; ring++) {
      const cap = ORBIT_FIRST + ORBIT_STEP * ring;
      for (let i = 0; i < cap && j < orbit.length; i++, j++) {
        orbit[j].ring = ring; orbit[j].perRing = cap; orbit[j].phase = (i / cap) * TAU + ring * 0.7;
      }
    }
    for (const s of fresh) { const p = this.slotOf(s); s.pos = p; s.from = { ...p }; s.dest = { ...p }; }
    for (const [s, target] of pendingFlights) { s.target = target; this.launch(s, target); }
    for (const s of [...this.stars.values()].filter((s) => s.target === "home").sort((a, b) => b.radius - a.radius)) {
      s.avoid = 0;
      if (s.flying) continue;
      s.pos = this.slotOf(s);
    }
    this.order = [...this.stars.values()];
    this.invalidate();
  }

  zoomBy(factor: number, anchor?: Vec) {
    const a = anchor ?? { x: this.safe().cx, y: this.safe().cy };
    this.zoomGoal = clamp(this.zoomGoal * factor, ZOOM_MIN, ZOOM_MAX);
    if (this.reduced) { this.zoom = this.zoomGoal; this.applyZoomAnchor(a); }
    this.invalidate();
  }
  resetView() {
    this.zoomGoal = 1; this.zoom = this.reduced ? 1 : this.zoom; this.panX = 0; this.panY = 0;
    this.invalidate();
  }
  focus(id: string) {
    const s = this.stars.get(id);
    if (!s) return;
    this.zoomGoal = clamp(Math.max(this.zoomGoal, 1.5), ZOOM_MIN, ZOOM_MAX);
    if (this.reduced) this.zoom = this.zoomGoal;
    const k = this.k();
    this.panX = (this.boundsView.cx - s.pos.x) * k;
    this.panY = (this.boundsView.cy - s.pos.y) * k;
    this.invalidate();
  }
  zoomLevel() { return this.zoom; }
  destroy() {
    this.alive = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    // The React host removes the listeners via listenAction's disposer.
  }

  private applyZoomAnchor(a: Vec) {
    const o = this.origin(), before = this.k(), after = this.kTrue(this.zoom);
    const wx = (a.x - o.x) / before, wy = (a.y - o.y) / before;
    this.zoom = this.zoomGoal;
    this.panX += a.x - wx * after - (a.x - wx * before);
    this.panY += a.y - wy * after - (a.y - wy * before);
  }
  private safe() {
    const l = Math.min(56, this.w * 0.4), r = Math.min(72, this.w * 0.4);
    const t = Math.min(82, this.h * 0.34), b = Math.min(150, this.h * 0.34);
    return { w: Math.max(120, this.w - l - r), h: Math.max(120, this.h - t - b), cx: l + (this.w - l - r) / 2, cy: t + (this.h - t - b) / 2 };
  }
  private kTrue(zoom: number) {
    const s = this.safe();
    return Math.max(0.05, Math.min(2.6, Math.min(s.w / this.boundsView.w, s.h / this.boundsView.h)) * zoom);
  }
  private k() { return this.kTrue(this.zoom); }
  private origin() { const k = this.k(), s = this.safe(); return { x: s.cx + this.panX - this.boundsView.cx * k, y: s.cy + this.panY - this.boundsView.cy * k }; }
  private screen(v: Vec) { const o = this.origin(), k = this.k(); return { x: o.x + v.x * k, y: o.y + v.y * k }; }
  private hit(x: number, y: number): Star | null {
    let best: Star | null = null, bd = Infinity;
    for (const s of this.order) {
      const p = this.screen(s.pos);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < Math.max(10, s.radius * this.k() + 5) && d < bd) { best = s; bd = d; }
    }
    return best;
  }
  private seedDust() {
    const rnd = mulberry32(20261218);
    this.dust = Array.from({ length: 460 }, () => ({
      x: rnd(), y: rnd(), r: 0.4 + rnd() * 1.3, a: 0.18 + rnd() * 0.55,
      sp: 0.4 + rnd() * 1.6, ph: rnd() * TAU,
    }));
  }
  private slotOf(s: Star): Vec {
    const L = this.layoutView;
    if (s.target === "orbit") {
      const r = ORBIT_CORE + ORBIT_GAP * s.ring;
      const th = s.phase + this.time * 0.22 * Math.pow(ORBIT_CORE / r, 1.5);
      const x = Math.cos(th) * r, y = Math.sin(th) * r * 0.86;
      return { x: L.orbit.x + x * Math.cos(L.orbitTilt) - y * Math.sin(L.orbitTilt), y: L.orbit.y + x * Math.sin(L.orbitTilt) + y * Math.cos(L.orbitTilt) };
    }
    const th = (s.arm * TAU) / L.arms + L.twist * s.u + s.jitterA + this.time * 0.011;
    const r = L.homeR * (0.32 + 0.64 * Math.pow(s.u, 0.9)) * (1 + s.jitterR + s.avoid);
    const x = Math.cos(th) * r, y = Math.sin(th) * r * L.squash;
    return { x: L.home.x + x * Math.cos(L.homeTilt) - y * Math.sin(L.homeTilt), y: L.home.y + x * Math.sin(L.homeTilt) + y * Math.cos(L.homeTilt) };
  }
  private launch(s: Star, target: "home" | "orbit") {
    const from = { ...s.pos };
    s.target = target;
    s.dest = this.slotOf(s);
    const dx = s.dest.x - from.x, dy = s.dest.y - from.y;
    const dist = Math.hypot(dx, dy) || 1;
    let nx = -dy / dist, ny = dx / dist;
    if (ny > 0 || (Math.abs(ny) < 1e-3 && nx < 0)) { nx = -nx; ny = -ny; }
    const lift = dist * 0.28;
    s.from = from; s.ctrl = { x: (from.x + s.dest.x) / 2 + nx * lift, y: (from.y + s.dest.y) / 2 + ny * lift };
    s.ft = 0;
    s.fdur = this.reduced ? 0 : clamp(1.1 + dist / 620, 1.4, 3);
    s.flying = true;
    s.trail = [{ ...from }];
    if (target === "orbit") s.flash = 1;
  }
  private wave(x: number, y: number, color: string) {
    if (this.reduced) return;
    this.waves.push({ x, y, t: 0, dur: 0.7, r: 54, color });
    if (this.waves.length > 40) this.waves.shift();
  }
  private invalidate() {
    if (!this.alive || this.raf) return;
    this.raf = requestAnimationFrame(this.frame);
  }
  private frame = (now: number) => {
    this.raf = 0;
    if (!this.alive) return;
    const dt = this.last ? clamp((now - this.last) / 1000, 0, 0.05) : 0;
    this.last = now;
    let active = false;
    if (!this.reduced) {
      this.time += dt;
      if (Math.abs(this.zoom - this.zoomGoal) > 0.001) {
        this.zoom += (this.zoomGoal - this.zoom) * Math.min(1, dt * 12);
        active = true;
      } else this.zoom = this.zoomGoal;
    } else this.zoom = this.zoomGoal;

    // Ease the displayed layout toward the target. A launch/recall changes the
    // orbit ring count → orbitR → both galaxy centers → bounds; easing these
    // keeps the whole background from snapping. Snap when close so we don't
    // redraw forever on a sub-pixel difference.
    if (this.layoutInit) {
      const V = this.layoutView, T = this.layout;
      const blend = this.reduced ? 1 : Math.min(1, dt * 6);
      const near = (a: number, b: number) => Math.abs(a - b) < 0.05;
      if (near(V.home.x, T.home.x) && near(V.home.y, T.home.y) &&
          near(V.orbit.x, T.orbit.x) && near(V.orbit.y, T.orbit.y) &&
          near(V.homeR, T.homeR) && near(V.orbitR, T.orbitR)) {
        V.home.x = T.home.x; V.home.y = T.home.y;
        V.orbit.x = T.orbit.x; V.orbit.y = T.orbit.y;
        V.homeR = T.homeR; V.orbitR = T.orbitR;
        V.arms = T.arms; V.twist = T.twist; V.squash = T.squash;
        V.orbitTilt = T.orbitTilt; V.homeTilt = T.homeTilt; V.portrait = T.portrait;
        this.boundsView = this.bounds;
      } else {
        V.home.x += (T.home.x - V.home.x) * blend;
        V.home.y += (T.home.y - V.home.y) * blend;
        V.orbit.x += (T.orbit.x - V.orbit.x) * blend;
        V.orbit.y += (T.orbit.y - V.orbit.y) * blend;
        V.homeR += (T.homeR - V.homeR) * blend;
        V.orbitR += (T.orbitR - V.orbitR) * blend;
        V.arms = T.arms; V.twist = T.twist; V.squash = T.squash;
        V.orbitTilt = T.orbitTilt; V.homeTilt = T.homeTilt; V.portrait = T.portrait;
        this.boundsView = boundsOf(V);
        active = true;
      }
    }

    for (const s of this.order) {
      if (s.flying) {
        if (this.reduced) { s.flying = false; s.pos = { ...s.dest }; s.trail = []; }
        else {
          s.ft += dt;
          const t = ease(clamp(s.ft / s.fdur, 0, 1));
          const u = 1 - t;
          s.pos = {
            x: u * u * s.from.x + 2 * u * t * s.ctrl.x + t * t * s.dest.x,
            y: u * u * s.from.y + 2 * u * t * s.ctrl.y + t * t * s.dest.y,
          };
          if (s.ft >= s.fdur) {
            s.flying = false;
            // Land on the current slot, not the frozen dest: the displayed
            // layout may have eased since launch, so this avoids a final hop.
            s.pos = this.slotOf(s);
            this.wave(s.pos.x, s.pos.y, this.starColor(s));
          }
          else { s.trail.push({ ...s.pos }); if (s.trail.length > 24) s.trail.shift(); active = true; }
        }
      } else if (!this.reduced) {
        s.pos = this.slotOf(s);
        active = true;
      }
      if (s.flash > 0) { s.flash = Math.max(0, s.flash - dt * 1.6); active = active || s.flash > 0; }
      if (s.appear < 1) { s.appear = Math.min(1, s.appear + dt * 3); active = active || s.appear < 1; }
    }
    for (const w of this.waves) { w.t += dt; if (w.t < w.dur) active = true; }
    this.waves = this.waves.filter((w) => w.t < w.dur);
    for (const g of this.pointerTrail) {
      g.age += dt;
      g.y += dt * 14; // a gentle downward drift, like a falling star
      if (g.age < g.life) active = true;
    }
    this.pointerTrail = this.pointerTrail.filter((g) => g.age < g.life);
    this.draw();
    if (Math.round(this.zoom * 100) !== this.lastView) { this.lastView = Math.round(this.zoom * 100); this.props.onView?.(this.zoom); }
    // The dust field and galaxy core keep breathing even with no projects.
    if (!this.reduced && !document.hidden) this.invalidate();
    else if (active && !this.reduced) this.invalidate();
  };

  // ---- drawing pipeline (ported from project-console's galaxy engine) ----

  private bakeBackdrop() {
    const key = `${this.w}x${this.h}|${this.dark}|${this.palette.bg0}|${this.palette.nebula.join(",")}`;
    if (this.backdrop && key === this.backdropKey) return;
    this.backdropKey = key;
    const W = Math.max(1, Math.ceil(this.w / 2)), H = Math.max(1, Math.ceil(this.h / 2));
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d");
    if (!g) return;
    const P = this.palette;
    const bg = g.createRadialGradient(W * 0.5, H * 0.42, 0, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
    bg.addColorStop(0, P.bg2); bg.addColorStop(0.5, P.bg1); bg.addColorStop(1, P.bg0);
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const col = (c: number, lighten: number) => this.dark ? P.nebula[c] : mix(P.nebula[c], "#ffffff", lighten);
    // Clouds are placed in screen-normalised space so they always sit inside
    // the viewport, even with no projects (small bounds → large zoom k).
    const clouds = [
      { x: 0.28, y: 0.34, r: 0.62, c: 0, a: 0.72 }, { x: 0.74, y: 0.58, r: 0.7, c: 1, a: 0.62 },
      { x: 0.52, y: 0.2, r: 0.5, c: 2, a: 0.5 }, { x: 0.4, y: 0.74, r: 0.56, c: 1, a: 0.46 },
      { x: 0.86, y: 0.28, r: 0.46, c: 0, a: 0.48 }, { x: 0.14, y: 0.66, r: 0.44, c: 2, a: 0.4 },
    ];
    g.globalCompositeOperation = this.dark ? "lighter" : "multiply";
    for (const cl of clouds) {
      const cx = cl.x * W, cy = cl.y * H, r = cl.r * Math.max(W, H);
      const base = col(cl.c, 0.35);
      const a = this.dark ? cl.a : Math.min(0.42, cl.a * 0.5);
      const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      grd.addColorStop(0, rgba(base, a)); grd.addColorStop(0.45, rgba(base, a * 0.4)); grd.addColorStop(1, rgba(base, 0));
      g.fillStyle = grd; g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    this.backdrop = c;
  }

  private drawField() {
    const c = this.ctx, P = this.palette, t = this.time;
    const ox = this.panX * 0.15, oy = this.panY * 0.15;
    c.fillStyle = P.dust;
    for (const d of this.dust) {
      const x = (((d.x * this.w - ox) % this.w) + this.w) % this.w;
      const y = (((d.y * this.h - oy) % this.h) + this.h) % this.h;
      const twinkle = this.reduced ? d.a : d.a * (0.68 + 0.32 * Math.sin(t * d.sp + d.ph));
      c.globalAlpha = this.dark ? twinkle : twinkle * 0.55;
      const s = d.r * 2;
      c.fillRect(x - d.r, y - d.r, s, s);
    }
    c.globalAlpha = 1;
  }

  private glowSprite(color: string): HTMLCanvasElement {
    const hit = this.sprites.get(color);
    if (hit) return hit;
    const c = document.createElement("canvas"); c.width = 128; c.height = 128;
    const g = c.getContext("2d");
    if (g) {
      const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      grd.addColorStop(0, rgba(color, 0.52)); grd.addColorStop(0.18, rgba(color, 0.2));
      grd.addColorStop(0.5, rgba(color, 0.055)); grd.addColorStop(1, rgba(color, 0));
      g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    }
    this.sprites.set(color, c); return c;
  }

  private orbSprite(color: string): HTMLCanvasElement {
    const hit = this.orbs.get(color);
    if (hit) return hit;
    const c = document.createElement("canvas"); c.width = 64; c.height = 64;
    const g = c.getContext("2d");
    if (g) {
      const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      if (!this.dark) {
        grd.addColorStop(0, rgba(mix(color, "#ffffff", 0.5).replace("rgb(", "#").replace(")", ""), 1));
        grd.addColorStop(0.3, rgba(color, 0.98)); grd.addColorStop(0.62, rgba(color, 0.92));
        grd.addColorStop(0.84, rgba(color, 0.72));
      } else {
        grd.addColorStop(0, "rgba(255,255,255,0.98)"); grd.addColorStop(0.18, "rgba(255,255,255,0.82)");
        grd.addColorStop(0.46, rgba(color, 0.96)); grd.addColorStop(0.8, rgba(color, 0.78));
      }
      grd.addColorStop(1, rgba(color, 0));
      g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    }
    this.orbs.set(color, c); return c;
  }

  private hazeSprite(which: "home" | "orbit"): HTMLCanvasElement {
    // Texture uses the stable target layout so easing never rebuilds sprites
    // mid-transition; drawGalaxy scales the finished texture by layoutView.
    const L = this.layout, P = this.palette;
    const boost = this.dark ? 1 : 1.8;
    const key = `${this.dark ? "d" : "l"}|${which}|${Math.round(which === "home" ? L.homeR : L.orbitR)}|${L.arms}|${P.arm}|${P.orbit}`;
    const hit = this.haze.get(key);
    if (hit) return hit;
    const S = 512, half = S / 2;
    const c = document.createElement("canvas"); c.width = S; c.height = S;
    const g = c.getContext("2d");
    if (g) {
      g.globalCompositeOperation = "lighter";
      const coreCol = which === "home" ? mix(P.arm, P.arm, 0.62) : P.orbit;
      const core = g.createRadialGradient(half, half, 0, half, half, half * (which === "home" ? 0.27 : 0.4));
      const coreA = (which === "home" ? 0.28 : 0.66) * boost;
      core.addColorStop(0, rgba(coreCol, coreA)); core.addColorStop(0.22, rgba(coreCol, coreA * 0.34)); core.addColorStop(1, rgba(coreCol, 0));
      g.fillStyle = core; g.fillRect(0, 0, S, S);
      if (which === "home") {
        const rnd = mulberry32(1337 + L.arms * 97);
        const n = Math.round(1500 + L.homeR * 2.2);
        for (let i = 0; i < n; i++) {
          const arm = i % L.arms;
          const u = Math.pow(rnd(), 0.72);
          const th = (arm * TAU) / L.arms + L.twist * u + gauss(rnd) * (0.1 + 0.2 * u);
          const r = 0.07 + 0.9 * u;
          const x = half + Math.cos(th) * r * half, y = half + Math.sin(th) * r * half;
          const size = 0.6 + rnd() * 2;
          const a = (0.035 + rnd() * 0.14) * (1 - 0.6 * u) * boost;
          g.fillStyle = rgba(mix(P.accent, P.arm, clamp(u * 1.8, 0, 1)), a);
          g.beginPath(); g.arc(x, y, size, 0, TAU); g.fill();
        }
        for (let i = 0; i < n * 0.35; i++) {
          const r = Math.sqrt(rnd()) * 0.95, th = rnd() * TAU;
          g.fillStyle = rgba(P.dust, (0.03 + rnd() * 0.06) * boost);
          g.beginPath(); g.arc(half + Math.cos(th) * r * half, half + Math.sin(th) * r * half, 0.5 + rnd() * 1.2, 0, TAU); g.fill();
        }
      } else {
        const rnd = mulberry32(4242);
        const disc = g.createRadialGradient(half, half, 0, half, half, half * 0.92);
        disc.addColorStop(0, rgba(P.orbit, 0.3 * boost)); disc.addColorStop(0.6, rgba(P.orbit, 0.1 * boost)); disc.addColorStop(1, rgba(P.orbit, 0));
        g.fillStyle = disc; g.fillRect(0, 0, S, S);
        for (let ring = 0; ring < Math.max(1, this.orbitRings()); ring++) {
          const r = (ORBIT_CORE + ORBIT_GAP * ring) / L.orbitR;
          for (let i = 0; i < 240; i++) {
            const th = rnd() * TAU, rr = r + gauss(rnd) * 0.012;
            g.fillStyle = rgba(P.orbit, (0.05 + rnd() * 0.14) * boost);
            g.beginPath(); g.arc(half + Math.cos(th) * rr * half, half + Math.sin(th) * rr * half, 0.5 + rnd() * 1.1, 0, TAU); g.fill();
          }
        }
      }
    }
    this.haze.set(key, c);
    if (this.haze.size > 8) this.haze.delete(this.haze.keys().next().value || "");
    return c;
  }
  private orbitRings() {
    // Match layoutOf: pre-size the ring count to the whole project set so a
    // launch/recall never makes rings pop in or out of the background.
    let rings = 0;
    for (let cap = 0; cap < this.order.length; rings++) cap += ORBIT_FIRST + ORBIT_STEP * rings;
    return Math.max(1, rings);
  }

  private starColor(s: Star): string {
    const P = this.palette;
    if (s.state === "conflict") return P.bad;
    if (s.color === "boot") return P.accent;
    if (s.color === "tomcat") return P.tomcat;
    if (s.color === "web") return WEB_STAR;
    if (s.color === "webroot") return WEBROOT_STAR;
    return P.other;
  }

  private drawGalaxy(which: "home" | "orbit") {
    const c = this.ctx, P = this.palette, L = this.layoutView, k = this.k();
    const center = which === "home" ? L.home : L.orbit;
    const R = (which === "home" ? L.homeR : L.orbitR) * k;
    const squash = which === "home" ? L.squash : 0.86;
    const tilt = which === "home" ? L.homeTilt + this.time * 0.011 : L.orbitTilt;
    const p = this.screen(center);
    c.save();
    c.translate(p.x, p.y); c.rotate(tilt); c.scale(R, R * squash);
    c.globalCompositeOperation = this.dark ? "lighter" : "multiply";
    // Constant per project set — a launch/recall must not flash the orbit haze.
    c.globalAlpha = which === "home" ? 1 : clamp(0.4 + this.order.length * 0.2, 0.4, 1);
    c.drawImage(this.hazeSprite(which), -1, -1, 2, 2);
    c.restore();
    c.globalAlpha = 1; c.globalCompositeOperation = "source-over";
    if (which === "orbit") {
      c.save(); c.translate(p.x, p.y); c.rotate(L.orbitTilt); c.scale(1, squash);
      c.lineWidth = 1 / k; c.setLineDash([3 / k, 7 / k]);
      c.strokeStyle = this.dark ? rgba(P.orbit, 0.08 + 0.2) : rgba(P.orbit, 0.7);
      for (let ring = 0; ring < this.orbitRings(); ring++) { c.beginPath(); c.arc(0, 0, ORBIT_CORE + ORBIT_GAP * ring, 0, TAU); c.stroke(); }
      c.setLineDash([]); c.restore();
    }
    c.globalAlpha = 0.9; c.fillStyle = P.text; c.font = `600 ${clamp(13 * k, 11, 18)}px ${FONT}`; c.textAlign = "center";
    c.fillText(which === "home" ? "母港星系" : "在轨星系", p.x, p.y + R * squash + 26);
    c.globalAlpha = 0.6; c.fillStyle = P.dim; c.font = `${clamp(11 * k, 10, 14)}px ${FONT}`;
    const n = this.order.filter((s) => s.target === (which === "home" ? "home" : "orbit")).length;
    c.fillText(n + " 颗恒星", p.x, p.y + R * squash + 44);
    c.globalAlpha = 1;
  }

  private drawStars() {
    const c = this.ctx, t = this.time, o = this.origin(), k = this.k();
    for (let pass = 0; pass < 2; pass++) {
      for (const s of this.order) {
        if ((s.flying ? 1 : 0) !== pass) continue;
        const r = s.radius;
        const fade = this.highlight && !this.highlight.has(s.id) && s.id !== this.selected ? 0.14 : 1;
        const a = s.appear * fade;
        const color = this.starColor(s);
        const dim = !s.enabled && !isOrbit(s.state) ? 0.5 : 1;
        const x = o.x + s.pos.x * k, y = o.y + s.pos.y * k;
        const gs = Math.min(r * (2.8 + 3.2 * s.heat) * (1 + s.flash * 0.9) * k, Math.max(GLOW_MAX_PX, r * k * 3.2));
        if (x < -gs || x > this.w + gs || y < -gs || y > this.h + gs) continue;
        if (!s.unrecognized) {
          c.globalCompositeOperation = this.dark ? "lighter" : "source-over";
          c.globalAlpha = a * dim * (this.dark ? 0.24 + 0.46 * s.heat : 0.3 + 0.42 * s.heat);
          c.drawImage(this.glowSprite(color), x - gs, y - gs, gs * 2, gs * 2);
        }
        c.globalCompositeOperation = "source-over";
        c.globalAlpha = a * dim;
        const orb = r * 1.18 * k;
        c.drawImage(this.orbSprite(color), x - orb, y - orb, orb * 2, orb * 2);
        c.globalAlpha = a;
        if (fade === 1) this.drawDecor(s, x, y, Math.max(2, r * k), k, t, color);
      }
    }
    c.globalAlpha = 1; c.globalCompositeOperation = "source-over";
  }

  private drawDecor(s: Star, x: number, y: number, r: number, k: number, t: number, color: string) {
    const c = this.ctx, P = this.palette, lw = 1 / k, st = s.state;
    if (s.flying) {
      c.strokeStyle = color; c.lineWidth = Math.max(1, r * 0.4); c.globalAlpha *= 0.5;
      c.beginPath();
      s.trail.forEach((v, i) => { const q = this.screen(v); if (i === 0) c.moveTo(q.x, q.y); else c.lineTo(q.x, q.y); });
      c.stroke(); c.globalAlpha /= 0.5;
    }
    if (st === "running") {
      const rot = -0.4, rx = r * 2.2, ry = r * 2.2 * 0.62;
      c.strokeStyle = rgba(P.good, this.dark ? 0.3 : 0.55); c.lineWidth = lw;
      c.beginPath(); c.ellipse(x, y, rx, ry, rot, 0, TAU); c.stroke();
      if (!this.reduced) {
        const a = t * 1.5 + s.phase;
        const ex = Math.cos(a) * rx, ey = Math.sin(a) * ry;
        const px = x + ex * Math.cos(rot) - ey * Math.sin(rot), py = y + ex * Math.sin(rot) + ey * Math.cos(rot);
        c.fillStyle = P.good; c.beginPath(); c.arc(px, py, Math.max(1.3, r * 0.3), 0, TAU); c.fill();
      }
    } else if (st === "starting") {
      c.strokeStyle = rgba(P.warn, 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 7))); c.lineWidth = 1.5 * lw;
      c.beginPath(); c.arc(x, y, r * 2.3, 0, TAU); c.stroke();
    } else if (st === "conflict") {
      c.strokeStyle = rgba(P.bad, 0.9); c.lineWidth = 2 * lw;
      c.beginPath(); c.arc(x, y, r * (2.3 + 0.5 * Math.sin(t * 5)), 0, TAU); c.stroke();
    } else if (!s.enabled) {
      c.strokeStyle = rgba(P.dim, this.dark ? 0.55 : 0.75); c.lineWidth = lw;
      c.beginPath(); const rr = r * 1.9;
      for (let i = 0; i < 10; i++) { const a0 = (i / 10) * TAU; c.moveTo(x + Math.cos(a0) * rr, y + Math.sin(a0) * rr); c.arc(x, y, rr, a0, a0 + (TAU / 10) * 0.55); }
      c.stroke();
    }
    if (s.flash > 0) {
      c.globalAlpha = s.flash * 0.6; c.strokeStyle = P.accent; c.lineWidth = 2;
      c.beginPath(); c.arc(x, y, r * (2 + 4 * (1 - s.flash)), 0, TAU); c.stroke(); c.globalAlpha = 1;
    }
    if (s.id === this.selected) {
      c.globalAlpha = 1; c.strokeStyle = P.text; c.lineWidth = 1.5;
      c.beginPath(); c.arc(x, y, r * 2.8, 0, TAU); c.stroke(); c.globalAlpha = 1;
    }
    // An unrecognised project is an unnamed asteroid: no label. It is still
    // selectable (the ring above) so its detail page can be opened to configure
    // it by hand — only its name is withheld until the scanner knows it.
    if (!s.unrecognized) {
      const label = s.name, ly = y - r - 8, fs = clamp(11 * k, 10, 14), dimmed = this.highlight && !this.highlight.has(s.id);
      c.globalAlpha = dimmed ? 0.3 : 1; c.font = `${s.id === this.selected ? 700 : 600} ${fs}px ${FONT}`; c.textAlign = "center";
      c.lineWidth = 3; c.lineJoin = "round"; c.strokeStyle = this.dark ? "rgba(3,6,18,0.92)" : "rgba(255,255,255,0.9)"; c.strokeText(label, x, ly);
      c.fillStyle = this.dark ? "#f2f4ff" : "#1b2140"; c.fillText(label, x, ly); c.globalAlpha = 1;
    }
  }

  private drawPointerTrail() {
    if (this.pointerTrail.length === 0) return;
    const c = this.ctx, P = this.palette;
    c.globalCompositeOperation = this.dark ? "lighter" : "source-over";
    for (const g of this.pointerTrail) {
      const t = g.age / g.life;
      const a = (1 - t) * (this.dark ? 0.7 : 0.5);
      // A small glint with a soft halo, fading and drifting down.
      const r = g.size * (1 + t * 0.6);
      c.globalAlpha = a * 0.5;
      c.drawImage(this.glowSprite(P.accent), g.x - r * 4, g.y - r * 4, r * 8, r * 8);
      c.globalAlpha = a;
      c.fillStyle = this.dark ? "#fff6da" : P.accent;
      c.beginPath(); c.arc(g.x, g.y, r, 0, TAU); c.fill();
    }
    c.globalAlpha = 1; c.globalCompositeOperation = "source-over";
  }

  private draw() {
    const c = this.ctx;
    c.save();
    c.clearRect(0, 0, this.w, this.h);
    this.bakeBackdrop();
    if (this.backdrop) {
      const dx = this.reduced ? 0 : Math.sin(this.time * 0.05) * 14, dy = this.reduced ? 0 : Math.cos(this.time * 0.037) * 10;
      c.drawImage(this.backdrop, dx - 18, dy - 14, this.w + 36, this.h + 28);
    }
    this.drawField();
    this.drawGalaxy("home");
    this.drawGalaxy("orbit");
    this.drawStars();
    this.drawPointerTrail();
    for (const w of this.waves) {
      const p = this.screen(w), k = this.k();
      c.globalAlpha = 1 - w.t / w.dur; c.strokeStyle = w.color; c.lineWidth = 1.5;
      c.beginPath(); c.arc(p.x, p.y, w.r * k * (w.t / w.dur), 0, TAU); c.stroke();
    }
    c.globalAlpha = 1; c.restore();
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width || 960));
    const h = Math.max(1, Math.round(rect.height || 600));
    const dpr = typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 2.5);
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w; this.h = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.backdropKey = "";
    this.invalidate();
  }
  private local(e: PointerEvent | WheelEvent | MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  onDown = (e: PointerEvent) => {
    const p = this.local(e);
    this.drag = { id: e.pointerId, x: p.x, y: p.y, px: this.panX, py: this.panY, moved: false };
    this.canvas.setPointerCapture?.(e.pointerId);
  };
  onMove = (e: PointerEvent) => {
    const p = this.local(e);
    // Leave a short-lived glint behind the cursor — a falling-star wake.
    // Throttled by time and capped so a fast sweep cannot flood the canvas.
    const now = performance.now();
    if (!this.reduced && now - this.lastTrailAt > 18) {
      this.lastTrailAt = now;
      this.pointerTrail.push({ x: p.x, y: p.y, age: 0, life: 0.55 + Math.random() * 0.35, size: 1.2 + Math.random() * 1.6 });
      if (this.pointerTrail.length > 64) this.pointerTrail.shift();
      this.invalidate();
    }
    if (this.drag && this.drag.id === e.pointerId) {
      const dx = p.x - this.drag.x, dy = p.y - this.drag.y;
      if (Math.hypot(dx, dy) > 3) this.drag.moved = true;
      if (this.drag.moved) { this.panX = this.drag.px + dx; this.panY = this.drag.py + dy; this.invalidate(); }
    } else this.props.onHover?.(this.hit(p.x, p.y)?.id ?? null);
  };
  onUp = (e: PointerEvent) => {
    const d = this.drag; this.drag = null;
    if (!d || d.moved || d.id !== e.pointerId) return;
    const p = this.local(e);
    this.props.onSelect?.(this.hit(p.x, p.y)?.id ?? null);
  };
  onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = this.local(e);
    this.zoomBy(e.deltaY < 0 ? 1.12 : 0.88, p);
  };
  onDouble = (e: MouseEvent) => {
    const p = this.local(e);
    const s = this.hit(p.x, p.y);
    if (s) this.props.onOpenDetail?.(s.id); else this.resetView();
  };
  onContext = (e: MouseEvent) => {
    e.preventDefault();
    const p = this.local(e);
    const s = this.hit(p.x, p.y);
    if (s) this.props.onQuick?.(s.id);
  };
  // Pointer listeners are installed by the React host with listenAction, so
  // each gesture is a certified interaction root. The handlers stay here —
  // they only need to know the canvas and the engine's own state.
}

export const GalaxyCanvas = forwardRef<GalaxyCanvasHandle, GalaxyCanvasProps>(function GalaxyCanvas(props, ref) {
  const host = useRef<HTMLCanvasElement>(null);
  const engine = useRef<Engine | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useImperativeHandle(ref, () => ({
    zoomBy: (f) => engine.current?.zoomBy(f),
    resetView: () => engine.current?.resetView(),
    focus: (id) => engine.current?.focus(id),
    zoomLevel: () => engine.current?.zoomLevel() ?? 1,
  }), []);

  useEffect(() => {
    const el = host.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const dark = (() => {
      const t = document.documentElement.dataset.theme;
      return t ? t === "dark" : !!matchMedia("(prefers-color-scheme: dark)").matches;
    })();
    const e = new Engine(el, ctx, propsRef.current, dark);
    engine.current = e;
    // Installed here, on the typed ref, so every gesture is a certified
    // interaction root; the handlers themselves live on the engine.
    const off = [
      listenAction(el, "pointerdown", { action: "galaxy.canvas.interact", listener: e.onDown as EventListener }),
      listenAction(el, "pointermove", { action: "galaxy.canvas.interact", listener: e.onMove as EventListener }),
      listenAction(el, "pointerup", { action: "galaxy.canvas.interact", listener: e.onUp as EventListener }),
      listenAction(el, "pointercancel", { action: "galaxy.canvas.interact", listener: e.onUp as EventListener }),
      listenAction(el, "wheel", { action: "galaxy.canvas.interact", listener: e.onWheel as EventListener }, { passive: false }),
      listenAction(el, "dblclick", { action: "galaxy.canvas.interact", listener: e.onDouble as EventListener }),
      listenAction(el, "contextmenu", { action: "galaxy.canvas.interact", listener: e.onContext as EventListener }),
    ];
    e.setReduced(propsRef.current.reducedMotion === true || !!mq?.matches);
    e.setProjects(propsRef.current.projects);
    e.setSelected(propsRef.current.selectedId ?? null);
    e.setHighlight(propsRef.current.highlightIds);
    const themeWatch = new MutationObserver(() => {
      const t = document.documentElement.dataset.theme;
      e.setPalette(propsRef.current.theme, t ? t === "dark" : !!matchMedia("(prefers-color-scheme: dark)").matches);
    });
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => e["resize"]());
    ro?.observe(el);
    const motion = () => e.setReduced(propsRef.current.reducedMotion === true || !!mq?.matches);
    if (mq) mq.addEventListener("change", motion);
    return () => {
      themeWatch.disconnect(); ro?.disconnect();
      if (mq) mq.removeEventListener("change", motion);
      off.forEach((stop) => stop());
      e.destroy(); engine.current = null;
    };
  }, []);

  useEffect(() => { engine.current?.setProjects(props.projects); }, [props.projects]);
  useEffect(() => { engine.current?.setSelected(props.selectedId ?? null); }, [props.selectedId]);
  useEffect(() => { engine.current?.setHighlight(props.highlightIds); }, [props.highlightIds]);
  useEffect(() => { engine.current?.setPalette(props.theme, document.documentElement.dataset.theme === "dark"); }, [props.theme]);
  useEffect(() => { engine.current?.setReduced(props.reducedMotion === true || !!matchMedia("(prefers-reduced-motion: reduce)").matches); }, [props.reducedMotion]);

  return <canvas ref={host} className="studio-galaxy-canvas" aria-label="Galaxy map" data-testid="galaxy-canvas" />;
});
