// Canvas 2D galaxy renderer. The drawing pipeline follows project-console's
// galaxy engine (backdrop bake, dust field, glow/orb/haze sprites, star decor)
// while keeping this component's own camera, flight, hit-testing and ref API.
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { listenAction } from "../listen";
import type { GalaxyProject } from "./types";
import { gauss, mix, mulberry32, rgba } from "./canvasMath";
import { ORBIT_FIRST, ORBIT_STEP, allocateHomeSlots, allocateOrbitSlots, angleDelta, planStarLabels } from "./galaxy-slots";

export interface GalaxyCanvasHandle {
  zoomBy: (factor: number) => void;
  resetView: () => void;
  focus: (id: string) => void;
  zoomLevel: () => number;
  /** Signal the start of a launch/recall: the star spins up in its current
   *  system before the 8-shaped transfer begins. */
  beginSpin: (id: string, target: "home" | "orbit") => void;
  /** Keep a spin-up alive while a slow stop is still in progress. */
  holdSpin: (id: string) => void;
  /** Release camera follow without changing the selection. */
  unfollow: () => void;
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
const ORBIT_CORE = 180;
const ORBIT_GAP = 110;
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
  homeAngle: number; homeU: number; homeAngleGoal: number; homeUGoal: number; homeSlotAssigned: boolean;
  ring: number; ringGoal: number; phase: number; phaseGoal: number; slotAssigned: boolean; seq: number; target: "home" | "orbit";
  enabled: boolean;
  pos: Vec; from: Vec; ctrl: Vec; dest: Vec; dest0: Vec; origin: Vec; tangentPt: Vec;
  ft: number; fdur: number; spin: number; swing: number; retreat: number; flying: boolean;
  // Lifecycle phase of a launch/recall: spin up in the current system, then a
  // figure-eight transfer to the other one; a failed start spins back home.
  flightPhase: "idle" | "spinning" | "transfer" | "failed";
  spinAngle: number; spinFrom: Vec; spinTarget: "home" | "orbit"; spinHome: "home" | "orbit";
  trail: Vec[]; flash: number; appear: number;
}
interface Wave { x: number; y: number; t: number; dur: number; r: number; color: string }
interface Layout { home: Vec; orbit: Vec; homeR: number; orbitR: number; arms: number; twist: number; squash: number; orbitTilt: number; homeTilt: number; portrait: boolean }
interface Bounds { cx: number; cy: number; w: number; h: number }
interface Dust { x: number; y: number; r: number; a: number; sp: number; ph: number; layer: number }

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
  if (portrait) return { home: { x: 0, y: 420 }, orbit: { x: 0, y: -460 }, homeR, orbitR, arms: 2, twist: 2.6, squash: 0.78, homeTilt: -0.32, orbitTilt: 0.38, portrait };
  // Leave a clear gulf between the two systems: with only 300px they read as
  // one crowded cluster and a launched star barely appears to travel.
  const gulf = Math.max(620, homeR + orbitR + 140);
  const span = homeR + orbitR + gulf;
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
  // While focused on one star, the camera follows it as it orbits or flies,
  // until the selection is cleared or the person pans manually.
  private followId: string | null = null;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private last = 0;
  private raf = 0;
  // Cap canvas repaints to ~30fps: the orbits are slow and continuous, so
  // halving the paint rate removes the stutter on dense star maps without
  // making motion look choppy.
  private paintAccum = 0;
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
  setSelected(id: string | null) {
    this.selected = id;
    // Clearing the selection also releases the camera follow.
    if (!id) this.unfollow();
    this.invalidate();
  }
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
          homeAngle: 0, homeU: 0.5, homeAngleGoal: 0, homeUGoal: 0.5, homeSlotAssigned: false,
          ring: 0, ringGoal: 0, phase: 0, phaseGoal: 0, slotAssigned: false, seq: 0, target, enabled: p.enabled !== false,
          pos: { x: 0, y: 0 }, from: { x: 0, y: 0 }, ctrl: { x: 0, y: 0 }, dest: { x: 0, y: 0 },
          dest0: { x: 0, y: 0 }, origin: { x: 0, y: 0 }, tangentPt: { x: 0, y: 0 },
          ft: 0, fdur: 1, spin: 0, swing: 0, retreat: 0, flying: false,
          flightPhase: "idle", spinAngle: 0, spinFrom: { x: 0, y: 0 },
          spinTarget: "home", spinHome: "home",
          trail: [], flash: 0, appear: 0,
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
      // A star already crossing between systems owns its flight: a state
      // refresh that reports the new target must not re-launch it mid-air,
      // which reads as a snap back to the origin. The in-flight target is set
      // at launch time, so a genuine opposite command still arrives as a
      // different target and is handled by the interrupted path.
      // A spin-up already set s.target to the destination. When the state
      // confirms that target, promote the spin to the transfer — otherwise
      // the spin times out and the star teleports into the slot on the next
      // idle frame.
      if (s.flightPhase === "spinning" && s.spinTarget === target) {
        pendingFlights.push([s, target]);
      } else if (s.target !== target && !s.flying) {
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
    // Reserve the destination slot BEFORE computing a flight path: a launch
    // aims at its final ring/phase from the first frame, and a poll arriving
    // mid-flight never reassigns the slot under it.
    const desired = new Map(pendingFlights);
    const wantOf = (s: Star) => desired.get(s) ?? s.target;
    for (const s of this.stars.values()) {
      // Release the system we are leaving; the destination gets its slot in
      // the allocator below only if it does not already own one.
      if (wantOf(s) === "home") s.slotAssigned = false;
      else s.homeSlotAssigned = false;
    }
    const orbitStars = [...this.stars.values()].filter((s) => wantOf(s) === "orbit");
    const homeStars = [...this.stars.values()].filter((s) => wantOf(s) === "home");
    allocateOrbitSlots(orbitStars);
    // Resolve home slots against the target layout so two groups sharing an arm
    // never hide behind each other.
    allocateHomeSlots(homeStars, this.layout);
    for (const s of fresh) {
      const p = this.slotOf(s);
      s.pos = p; s.from = { ...p }; s.dest = { ...p }; s.dest0 = { ...p }; s.origin = { ...p };
    }
    for (const [s, target] of pendingFlights) this.launch(s, target);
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
    this.unfollow();
    this.zoomGoal = 1; this.zoom = this.reduced ? 1 : this.zoom; this.panX = 0; this.panY = 0;
    this.invalidate();
  }
  focus(id: string) {
    const s = this.stars.get(id);
    if (!s) return;
    this.followId = id;
    this.canvas.dataset.follow = id;
    this.zoomGoal = clamp(Math.max(this.zoomGoal, 1.5), ZOOM_MIN, ZOOM_MAX);
    if (this.reduced) this.zoom = this.zoomGoal;
    const k = this.k();
    this.panX = (this.boundsView.cx - s.pos.x) * k;
    this.panY = (this.boundsView.cy - s.pos.y) * k;
    this.invalidate();
  }
  /** Stop following the focused star (called when selection is cleared). */
  unfollow() { this.followId = null; this.canvas.dataset.follow = ""; }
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
    this.dust = Array.from({ length: 460 }, (_, i) => ({
      x: rnd(), y: rnd(), r: 0.4 + rnd() * 1.3, a: 0.18 + rnd() * 0.55,
      sp: 0.4 + rnd() * 1.6, ph: rnd() * TAU, layer: i % 4 === 0 ? 1 : 0,
    }));
  }
  /** lead > 0 aims upstream of the live slot: the star lands where the orbit
   *  is coming from and then rides the rotation, instead of arriving at the
   *  far side and appearing to reverse. */
  private slotOf(s: Star, lead = 0): Vec {
    const L = this.layoutView;
    if (s.target === "orbit") {
      const r = ORBIT_CORE + ORBIT_GAP * s.ring;
      const speed = 0.22 * Math.pow(ORBIT_CORE / r, 1.5);
      const th = s.phase + this.time * speed - lead * speed;
      const x = Math.cos(th) * r, y = Math.sin(th) * r * 0.86;
      return { x: L.orbit.x + x * Math.cos(L.orbitTilt) - y * Math.sin(L.orbitTilt), y: L.orbit.y + x * Math.sin(L.orbitTilt) + y * Math.cos(L.orbitTilt) };
    }
    const th = s.homeAngle + this.time * 0.011 - lead * 0.011;
    const r = L.homeR * s.homeU * (1 + s.avoid);
    const x = Math.cos(th) * r, y = Math.sin(th) * r * L.squash;
    return { x: L.home.x + x * Math.cos(L.homeTilt) - y * Math.sin(L.homeTilt), y: L.home.y + x * Math.sin(L.homeTilt) + y * Math.cos(L.homeTilt) };
  }
  /** Clockwise tangent (unit vector) of a system at a given point. Both
   *  systems rotate with increasing phase; on screen (y down) that reads as
   *  clockwise. A launch should first accelerate along this tangent, then
   *  break away — flying straight at the target looks like a sudden reverse. */
  private tangentAt(center: Vec, pos: Vec): Vec {
    const rx = pos.x - center.x, ry = pos.y - center.y;
    const len = Math.hypot(rx, ry) || 1;
    // Clockwise tangent in screen coords (y down) is the radial vector rotated
    // +90°: (x,y) -> (-y,x).
    return { x: -ry / len, y: rx / len };
  }
  /** Start the spin-up phase: the star accelerates around its own system's
   *  orbit. A later sync that reports the new state promotes this to the
   *  figure-eight transfer; if the start fails, the spin simply unwinds. */
  beginSpin(id: string, target: "home" | "orbit") {
    const s = this.stars.get(id);
    if (!s || s.flying || this.reduced) return;
    s.flightPhase = "spinning";
    s.spinFrom = { ...s.pos };
    s.spinAngle = 0;
    s.flying = true;
    s.ft = 0;
    s.fdur = 2.6; // one unhurried lap before the transfer is confirmed
    s.trail = [{ ...s.pos }];
    s.spinTarget = target; // desired destination; s.target stays the home system until promoted
    s.spinHome = s.target;
    // Pending target is remembered for the promotion in launch().
    s.dest = { ...s.pos };
    s.dest0 = { ...s.pos };
    s.origin = { ...s.pos };
    this.invalidate();
  }
  /** A backend shutdown can take 20s; keep the spin running until the kernel
   *  confirms it instead of unwinding and flying back out in the meantime. */
  holdSpin(id: string) {
    const s = this.stars.get(id);
    if (!s || s.flightPhase !== "spinning") return;
    if (s.fdur - s.ft < 2) s.fdur = s.ft + 2.6;
    this.invalidate();
  }

  private launch(s: Star, target: "home" | "orbit") {
    // A spin that was started optimistically is now confirmed: promote it to
    // the figure-eight transfer instead of restarting from scratch.
    if (s.flightPhase === "spinning") {
      s.flightPhase = "transfer";
      s.ft = 0;
      s.fdur = this.reduced ? 0 : clamp(4.2 + Math.abs(this.layoutView.orbit.x - this.layoutView.home.x) / 320, 5.2, 7.2);
      s.from = { ...s.pos };
      s.target = target;
      s.dest = this.slotOf(s, s.fdur);
      s.trail = [{ ...s.pos }];
      return;
    }
    const interrupted = s.flying;
    // Capture the tangent of the system the star is leaving BEFORE switching
    // target: s.target still names the current system at this point.
    const L = this.layoutView;
    const leavingCenter = s.target === "orbit" ? L.orbit : L.home;
    const tangent = this.tangentAt(leavingCenter, s.pos);
    s.target = target;
    if (interrupted) {
      // A launch/recall that failed mid-flight must not snap into a reverse
      // arc: keep the current spiral turning and ease the landing back to the
      // star's own origin, giving the operation room to settle. A tiny nonzero
      // retreat makes frame() blend toward that origin instead of the live
      // slot (which would yank the star to the opposite system instantly).
      s.dest0 = { ...s.pos };
      s.dest = { ...s.origin };
      s.ctrl = { x: (s.pos.x + s.origin.x) / 2, y: (s.pos.y + s.origin.y) / 2 };
      s.tangentPt = { ...s.pos };
      s.retreat = 0.001;
      s.fdur = Math.max(s.fdur, s.ft + 1.8);
      s.flying = true;
      return;
    }
    const from = { ...s.pos };
    s.origin = from;
    s.ft = 0;
    s.spin = 0;
    s.retreat = 0;
    s.fdur = this.reduced ? 0 : clamp(2.8 + Math.hypot((this.slotOf(s, 5).x - from.x), (this.slotOf(s, 5).y - from.y)) / 340, 3.4, 5.2);
    // Aim at the destination system's position when we land: for the orbit
    // that is the upstream point so the star rolls into the rotation; for home
    // it is the spiral arm's coming position.
    s.dest = this.slotOf(s, s.fdur);
    s.dest0 = { ...s.dest };
    const dx = s.dest.x - from.x, dy = s.dest.y - from.y;
    const dist = Math.hypot(dx, dy) || 1;
    // First accelerate ALONG the clockwise tangent of the system being left,
    // then break away. This is the gravity feel: the star speeds up in its
    // current orbit before it can escape, rather than reversing direction.
    const boost = clamp(dist * 0.3, 70, 190);
    s.tangentPt = { x: from.x + tangent.x * boost, y: from.y + tangent.y * boost };
    // The curve leaves along the tangent: put control 1 on the tangent ray and
    // control 2 near the destination, offset toward the tangent side so the
    // whole arc keeps flowing clockwise instead of cutting straight across.
    s.from = from;
    s.ctrl = {
      x: s.tangentPt.x + (s.dest.x - s.tangentPt.x) * 0.35,
      y: s.tangentPt.y + (s.dest.y - s.tangentPt.y) * 0.35,
    };
    s.swing = clamp(dist * 0.16, 24, 80);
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

    // Ease reserved slots toward their goals so any rebalance glides into
    // place instead of snapping a star mid-flight.
    const slotBlend = this.reduced ? 1 : Math.min(1, dt * 3.2);
    for (const s of this.order) {
      const dPhase = angleDelta(s.phase, s.phaseGoal);
      const dRing = s.ringGoal - s.ring;
      const dHome = angleDelta(s.homeAngle, s.homeAngleGoal);
      const dU = s.homeUGoal - s.homeU;
      if (Math.abs(dPhase) > 1e-4 || Math.abs(dRing) > 1e-4 || Math.abs(dHome) > 1e-4 || Math.abs(dU) > 1e-4) {
        s.phase += dPhase * slotBlend;
        s.ring += dRing * slotBlend;
        s.homeAngle += dHome * slotBlend;
        s.homeU += dU * slotBlend;
        active = true;
      }
    }

    for (const s of this.order) {
      if (s.flying) {
        if (this.reduced) { s.flying = false; s.pos = { ...s.dest }; s.trail = []; }
        else {
          s.ft += dt;
          const raw = clamp(s.ft / s.fdur, 0, 1);
          if (s.flightPhase === "spinning") {
            // Start-up: one slow, even lap around the current system's centre.
            // Constant angular speed and constant radius — predictable, no
            // acceleration, and it ends exactly where it began.
            const L = this.layoutView;
            const dh = Math.hypot(s.spinFrom.x - L.home.x, s.spinFrom.y - L.home.y);
            const do_ = Math.hypot(s.spinFrom.x - L.orbit.x, s.spinFrom.y - L.orbit.y);
            const center = dh <= do_ ? L.home : L.orbit;
            const dx = s.spinFrom.x - center.x, dy = s.spinFrom.y - center.y;
            const r = Math.hypot(dx, dy) || 1;
            const base = Math.atan2(dy, dx);
            const angle = base + raw * TAU;
            s.pos = { x: center.x + Math.cos(angle) * r, y: center.y + Math.sin(angle) * r };
            s.spin = angle;
            s.trail.push({ ...s.pos }); if (s.trail.length > 40) s.trail.shift();
            if (s.ft >= s.fdur) {
              // No success confirmation: unwind to the starting slot.
              s.flightPhase = "failed";
              s.ft = 0;
              s.fdur = 0.7;
              s.spinFrom = { ...s.pos };
            }
            active = true;
          } else if (s.flightPhase === "failed") {
            const t = ease(raw);
            s.pos = { x: s.spinFrom.x + (s.origin.x - s.spinFrom.x) * t, y: s.spinFrom.y + (s.origin.y - s.spinFrom.y) * t };
            s.spin = raw * Math.PI;
            s.trail.push({ ...s.pos }); if (s.trail.length > 40) s.trail.shift();
            if (s.ft >= s.fdur) { s.flying = false; s.flightPhase = "idle"; s.spin = 0; s.pos = this.slotOf(s); }
            active = true;
          } else {
          // One continuous, monotone flight. No phase switching and no
          // oscillating sin() on x — that was the unpredictable left-right
          // flicker. A single cubic Bezier carries the star from the spin-up
          // point to the destination's live slot; a small spiral is folded
          // into the curve's first 25% so the star visibly accelerates around
          // its own system before breaking away.
          const t = raw;
          const u = 1 - t;
          const dest = this.slotOf(s, Math.max(0, s.fdur - s.ft));
          // Control points: leave along the clockwise tangent (P1), approach
          // the destination along its incoming tangent (P2). Both are fixed
          // relative to the live endpoints, so the path is smooth and stable.
          const p0 = s.from;
          const p3 = dest;
          const dx = p3.x - p0.x, dy = p3.y - p0.y;
          const dist = Math.hypot(dx, dy) || 1;
          const nx = -dy / dist, ny = dx / dist;
          const lift = Math.min(dist * 0.38, 240);
          const p1 = { x: p0.x + dx * 0.22 + nx * lift, y: p0.y + dy * 0.22 + ny * lift };
          const p2 = { x: p0.x + dx * 0.78 + nx * lift * 0.7, y: p0.y + dy * 0.78 + ny * lift * 0.7 };
          const uu = u * u, tt = t * t;
          let x = uu * u * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + tt * t * p3.x;
          let y = uu * u * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + tt * t * p3.y;
          // A gentle spiral around the departure point during the first 30%.
          // Its envelope is zero at both ends, so it cannot cause a jump.
          if (s.swing > 0) {
            const env = Math.sin(Math.PI * Math.min(1, t / 0.3)) * (1 - t);
            const a = t * TAU * 1.15;
            x += Math.cos(a) * s.swing * env;
            y += Math.sin(a) * s.swing * env * 0.7;
          }
          s.pos = { x, y };
          // Visual self-spin only; it never moves the star off the path.
          s.spin = t * TAU;
          s.trail.push({ ...s.pos }); if (s.trail.length > 40) s.trail.shift();
          if (s.ft >= s.fdur) {
            s.flying = false;
            s.flightPhase = "idle";
            s.spin = 0;
            // The Bezier already ends at the reserved live slot; land exactly
            // on it so the hand-off to the orbit rotation has no jump.
            s.pos = this.slotOf(s);
            this.wave(s.pos.x, s.pos.y, this.starColor(s));
          }
          active = true;
        }
      }
      }
      if (!s.flying && !this.reduced) {
        s.pos = this.slotOf(s);
        active = true;
      }
      if (s.flash > 0) { s.flash = Math.max(0, s.flash - dt * 1.6); active = active || s.flash > 0; }
      if (s.appear < 1) { s.appear = Math.min(1, s.appear + dt * 3); active = active || s.appear < 1; }
    }
    // Camera follow: keep the focused star centred while it orbits or flies.
    // Smooth it so the view glides with the star rather than jittering on its
    // per-frame position. Cleared on deselect, reset, or manual panning.
    if (this.followId) {
      const f = this.stars.get(this.followId);
      if (f) {
        const k = this.k();
        const tx = (this.boundsView.cx - f.pos.x) * k;
        const ty = (this.boundsView.cy - f.pos.y) * k;
        const blend = this.reduced ? 1 : Math.min(1, dt * 10);
        this.panX += (tx - this.panX) * blend;
        this.panY += (ty - this.panY) * blend;
        active = true;
      } else {
        this.unfollow();
      }
    }
    for (const w of this.waves) { w.t += dt; if (w.t < w.dur) active = true; }
    this.waves = this.waves.filter((w) => w.t < w.dur);
    for (const g of this.pointerTrail) {
      g.age += dt;
      g.y += dt * 14; // a gentle downward drift, like a falling star
      if (g.age < g.life) active = true;
    }
    this.pointerTrail = this.pointerTrail.filter((g) => g.age < g.life);
    this.paintAccum += dt;
    if (this.paintAccum >= 1 / 30 || this.reduced) {
      this.paintAccum = 0;
      this.draw();
    }
    if (Math.round(this.zoom * 100) !== this.lastView) { this.lastView = Math.round(this.zoom * 100); this.props.onView?.(this.zoom); }
    // The dust field and galaxy core keep breathing even with no projects.
    if (!this.reduced && !document.hidden) this.invalidate();
    else if (active && !this.reduced) this.invalidate();
  };

  // ---- drawing pipeline (ported from project-console's galaxy engine) ----

  private backdropMargin() {
    return Math.max(140, Math.round(Math.max(this.w, this.h) * 0.24));
  }

  private bakeBackdrop() {
    const margin = this.backdropMargin();
    const key = `${this.w}x${this.h}|${margin}|${this.dark}|${this.palette.bg0}|${this.palette.nebula.join(",")}`;
    if (this.backdrop && key === this.backdropKey) return;
    this.backdropKey = key;
    // Bake with a margin around the viewport so the nebula can pan with the
    // camera instead of staying glued to the screen during a launch/recall.
    const W = Math.max(1, Math.ceil((this.w + margin * 2) / 2)), H = Math.max(1, Math.ceil((this.h + margin * 2) / 2));
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d");
    if (!g) return;
    const P = this.palette, M = margin / 2, VW = this.w / 2, VH = this.h / 2;
    const bg = g.createRadialGradient(M + VW * 0.5, M + VH * 0.42, 0, M + VW * 0.5, M + VH * 0.5, Math.max(W, H) * 0.78);
    bg.addColorStop(0, P.bg2); bg.addColorStop(0.5, P.bg1); bg.addColorStop(1, P.bg0);
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const col = (c: number, lighten: number) => this.dark ? P.nebula[c] : mix(P.nebula[c], "#ffffff", lighten);
    // Clouds are placed in viewport-normalised space so they always sit inside
    // the viewport, even with no projects (small bounds → large zoom k).
    const clouds = [
      { x: 0.28, y: 0.34, r: 0.62, c: 0, a: 0.72 }, { x: 0.74, y: 0.58, r: 0.7, c: 1, a: 0.62 },
      { x: 0.52, y: 0.2, r: 0.5, c: 2, a: 0.5 }, { x: 0.4, y: 0.74, r: 0.56, c: 1, a: 0.46 },
      { x: 0.86, y: 0.28, r: 0.46, c: 0, a: 0.48 }, { x: 0.14, y: 0.66, r: 0.44, c: 2, a: 0.4 },
    ];
    g.globalCompositeOperation = this.dark ? "lighter" : "multiply";
    for (const cl of clouds) {
      const cx = M + cl.x * VW, cy = M + cl.y * VH, r = cl.r * Math.max(VW, VH);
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
    c.fillStyle = P.dust;
    for (const d of this.dust) {
      // Two depths: near dust tracks the camera more closely than far dust,
      // so following a flying star gives the starfield real parallax instead
      // of a wallpaper sliding behind the galaxy.
      const factor = d.layer ? 0.55 : 0.28;
      const ox = this.panX * factor, oy = this.panY * factor;
      const x = (((d.x * this.w - ox) % this.w) + this.w) % this.w;
      const y = (((d.y * this.h - oy) % this.h) + this.h) % this.h;
      const twinkle = this.reduced ? d.a : d.a * (0.68 + 0.32 * Math.sin(t * d.sp + d.ph));
      c.globalAlpha = (this.dark ? twinkle : twinkle * 0.55) * (d.layer ? 1 : 0.85);
      const s = d.r * (d.layer ? 2.4 : 2);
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
    const labels = planStarLabels(this.order, o, k, { w: this.w, h: this.h, selected: this.selected });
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
        if (fade === 1) this.drawDecor(s, x, y, Math.max(2, r * k), k, t, color, labels);
      }
    }
    c.globalAlpha = 1; c.globalCompositeOperation = "source-over";
  }

  private drawDecor(s: Star, x: number, y: number, r: number, k: number, t: number, color: string, labels: Map<string, Vec>) {
    const c = this.ctx, P = this.palette, lw = 1 / k, st = s.state;
    if (s.flying) {
      c.strokeStyle = color; c.lineWidth = Math.max(1, r * 0.4); c.globalAlpha *= 0.5;
      c.beginPath();
      s.trail.forEach((v, i) => { const q = this.screen(v); if (i === 0) c.moveTo(q.x, q.y); else c.lineTo(q.x, q.y); });
      c.stroke(); c.globalAlpha /= 0.5;
      // A spinning arc makes the full turn visible while the star swings.
      c.strokeStyle = color; c.lineWidth = Math.max(1, r * 0.3); c.globalAlpha *= 0.7;
      c.beginPath(); c.arc(x, y, r * 2.4, s.spin, s.spin + TAU * 0.62); c.stroke();
      c.globalAlpha /= 0.7;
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
      const label = s.name, fs = clamp(11 * k, 10, 14), dimmed = this.highlight && !this.highlight.has(s.id);
      const place = labels.get(s.id) ?? { x, y: y - r - 8 };
      c.globalAlpha = dimmed ? 0.3 : 1; c.font = `${s.id === this.selected ? 700 : 600} ${fs}px ${FONT}`; c.textAlign = "center";
      c.lineWidth = 3; c.lineJoin = "round"; c.strokeStyle = this.dark ? "rgba(3,6,18,0.92)" : "rgba(255,255,255,0.9)"; c.strokeText(label, place.x, place.y);
      c.fillStyle = this.dark ? "#f2f4ff" : "#1b2140"; c.fillText(label, place.x, place.y); c.globalAlpha = 1;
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
      const M = this.backdropMargin();
      const dx = this.reduced ? 0 : Math.sin(this.time * 0.05) * 14, dy = this.reduced ? 0 : Math.cos(this.time * 0.037) * 10;
      const px = clamp(-this.panX * 0.22, -M * 0.6, M * 0.6);
      const py = clamp(-this.panY * 0.22, -M * 0.6, M * 0.6);
      c.drawImage(this.backdrop, px + dx - M, py + dy - M, this.w + M * 2, this.h + M * 2);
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
      // Dragging the map by hand releases the focused-star follow.
      if (this.drag.moved) { this.unfollow(); this.panX = this.drag.px + dx; this.panY = this.drag.py + dy; this.invalidate(); }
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
    beginSpin: (id, target) => engine.current?.beginSpin(id, target),
    holdSpin: (id) => engine.current?.holdSpin(id),
    unfollow: () => engine.current?.unfollow(),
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
