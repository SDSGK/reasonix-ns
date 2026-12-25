// Canvas 2D galaxy renderer with its own camera, flight, hit-testing and ref API.
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { listenAction } from "../listen";
import type { GalaxyProject } from "./types";
import { ORB_SCALE, PARTICLE_GLOBAL_MAX, SWAY_CLEAR_MARGIN, TAU, appendTrack, homeSway, mix, mulberry32, rgba, satelliteOrbit, satelliteRadius, starOrbRadius, stepParticles, type MotionParticle, type TrackPoint, type Vec } from "./canvasMath";
import { HOME_DIRS, HOME_NAMES, ORBIT_FIRST, ORBIT_STEP, allocateHomeSlots, allocateOrbitSlots, angleDelta, hitStar, homeCompassDistance, homePortOf, planStarLabels, resolveSatellites } from "./galaxy-slots";
import { ORBIT_CORE, ORBIT_GAP, ORB_LIGHT_ANGLE, bakeDomainHaze, clearOrbSpriteCaches, createOrbSpriteCaches, glowSprite, orbSprite, orbStyleOf, paintParticles, paintRing, paintTrack } from "./galaxy-orb-sprite";
import { domainHarmony, domainOf } from "./palette";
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
  /** Current adaptive paint tier (60 / 30 / 15). */
  fps: () => FpsTier;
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
interface Palette { bg0: string; bg1: string; bg2: string; dust: string; arm: string; orbit: string; text: string; dim: string; accent: string; good: string; warn: string; bad: string; boot: string; tomcat: string; web: string; webroot: string; other: string; nebula: [string, string, string] }
const ZOOM_MIN = 0.5, ZOOM_MAX = 6, HOME_MIN = 240, HOME_MAX = 520, GROWTH = 700;
/** Focus settles at a balanced 340% view regardless of the previous zoom. */
export const FOCUS_ZOOM = 3.4;
const GLOW_MAX_PX = 180;
const WEB_STAR = "#4d9fec", WEBROOT_STAR = "#d9a24a";
const FONT = 'Inter var, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
const BASE: Record<"nebula" | "mint" | "sunset", { dark: Palette; light: Palette }> = {
  nebula: {
    dark: { bg0: "#020308", bg1: "#04060e", bg2: "#080b18", dust: "#64749c", arm: "#2b3b60", orbit: "#2f9c76", text: "#eef0f6", dim: "#98a0b8", accent: "#c99b4e", good: "#7fd9a6", warn: "#f0c05a", bad: "#f07c70", boot: "#4a86c0", tomcat: "#c07e3c", web: WEB_STAR, webroot: WEBROOT_STAR, other: "#8778c4", nebula: ["#160f2e", "#0d1f36", "#241028"] },
    light: { bg0: "#f2f5fb", bg1: "#e4eaf6", bg2: "#d5def0", dust: "#6c81ae", arm: "#849bc4", orbit: "#1baf7a", text: "#232838", dim: "#6a7086", accent: "#8a5300", good: "#1baf7a", warn: "#a86a10", bad: "#c04a3a", boot: "#2a78d6", tomcat: "#d95926", web: "#2a78d6", webroot: "#a87820", other: "#6f5fc0", nebula: ["#c6b8ea", "#b6d2f0", "#f0c0d8"] },
  },
  mint: {
    dark: { bg0: "#020605", bg1: "#040c0a", bg2: "#071612", dust: "#577d70", arm: "#1e4d42", orbit: "#398f73", text: "#e6f0ea", dim: "#92a9a0", accent: "#a8b96e", good: "#7fd9a6", warn: "#e8c978", bad: "#ee8278", boot: "#438f9c", tomcat: "#b87e44", web: WEB_STAR, webroot: WEBROOT_STAR, other: "#77a68f", nebula: ["#0a2833", "#103528", "#20351a"] },
    light: { bg0: "#eef7f2", bg1: "#dfefe6", bg2: "#cde7d9", dust: "#5f947f", arm: "#7dae9b", orbit: "#158f68", text: "#26332d", dim: "#5d7068", accent: "#4d7020", good: "#158f68", warn: "#8a6810", bad: "#b04a3a", boot: "#227f9a", tomcat: "#b85a20", web: "#2a78d6", webroot: "#a87820", other: "#3d9878", nebula: ["#a8dcc8", "#bce8d8", "#d4e8a8"] },
  },
  sunset: {
    dark: { bg0: "#050204", bg1: "#0c060a", bg2: "#160a10", dust: "#8d6864", arm: "#5b303c", orbit: "#a67538", text: "#f4ebe7", dim: "#b09a9a", accent: "#c99c4c", good: "#8fd0a0", warn: "#f2b848", bad: "#f07868", boot: "#a05f6c", tomcat: "#b87a3c", web: WEB_STAR, webroot: WEBROOT_STAR, other: "#90689a", nebula: ["#2d1124", "#3a1b18", "#231732"] },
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
const isUnrecognized = (type: string): boolean => {
  const t = String(type ?? "").toLowerCase();
  return t === "" || t === "unknown";
};
interface Star {
  id: string; name: string; state: string; group: string; type: string; uses: number; score: number; color: "boot" | "tomcat" | "web" | "webroot" | "other"; unrecognized: boolean;
  radius: number; heat: number; arm: number; u: number; jitterA: number; jitterR: number; avoid: number;
  homeAngle: number; homeU: number; homeAngleGoal: number; homeUGoal: number; homeSlotAssigned: boolean; homePort: number;
  ring: number; ringGoal: number; phase: number; phaseGoal: number; slotAssigned: boolean; seq: number; target: "home" | "orbit"; enabled: boolean;
  pos: Vec; from: Vec; ctrl: Vec; dest: Vec; dest0: Vec; origin: Vec; tangentPt: Vec;
  ft: number; fdur: number; spin: number; swing: number; retreat: number; flying: boolean; flightPhase: "idle" | "spinning" | "transfer" | "failed";
  spinAngle: number; spinFrom: Vec; spinTarget: "home" | "orbit"; spinHome: "home" | "orbit"; flash: number; appear: number;
  satelliteOf: string | null; moonIndex: number; moonCount: number; moonSeed: number; hostPos: Vec | null; style: number; decorSeed: number; moonlets: number;
  hueVar: number; body: string; bodyFrom: string; bodyTo: string; bodyBlend: number; bodyDomain: string;
  track: TrackPoint[]; trackAt: number; trackDist: number; partAt: number; lastPos: Vec;
}
interface Wave { x: number; y: number; t: number; dur: number; r: number; color: string }
interface Layout { homes: Vec[]; orbit: Vec; homeR: number; orbitR: number; arms: number; twist: number; squash: number; orbitTilt: number; homeTilt: number; portrait: boolean }
interface Bounds { cx: number; cy: number; w: number; h: number }
interface Dust { x: number; y: number; r: number; a: number; sp: number; ph: number; layer: number }
interface Meteor { ring: number; th: number; r: number; sp: number; size: number; spin: number; shape: number[] }
function paletteOf(theme: string, dark: boolean): Palette {
  const key = theme === "mint" || theme === "sunset" ? theme : "nebula";
  const base = BASE[key][dark ? "dark" : "light"];
  if (typeof window === "undefined") return base;
  const css = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => (css.getPropertyValue(name).trim() || fallback);
  return {
    ...base, text: read("--text", base.text), dim: read("--muted", base.dim),
    accent: read("--accent", base.accent), good: read("--ok", base.good), warn: read("--warn", base.warn), bad: read("--err", base.bad),
    boot: read("--cat-1", base.boot), tomcat: read("--cat-2", base.tomcat), web: read("--cat-3", base.web), webroot: read("--cat-4", base.webroot),
    other: read("--cat-5", base.other),
  };
}
const homeBase = (L: Layout, port: number) => L.homes[port] ?? L.homes[0];
/** Smooth invert ease for camera focus moves; 0 at start, 1 at arrival. */
export const focusEase = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
export type FpsTier = 60 | 30 | 15;
const FPS_BUDGET_MS: Record<FpsTier, number> = { 60: 1000 / 60, 30: 1000 / 30, 15: 1000 / 15 };
/** Adaptive paint tier: downgrade above 85% of the current frame budget,
 *  upgrade only below half of the next tier's budget (hysteresis), capped at `cap`. */
export function chooseFpsTier(avgMs: number, current: FpsTier, cap: FpsTier = 60, gapMs = 0): FpsTier {
  const load = Math.max(avgMs, gapMs > 0 ? gapMs * 0.55 : 0);
  if (load > FPS_BUDGET_MS[current] * 0.85) return current === 60 ? 30 : 15;
  const next: FpsTier = current === 15 ? 30 : 60;
  return current < cap && avgMs < FPS_BUDGET_MS[next] * 0.5 && (gapMs <= 0 || gapMs < FPS_BUDGET_MS[next] * 1.3) ? next : current;
}
function layoutOf(stars: Star[], portrait: boolean): Layout {
  const total = stars.reduce((s, p) => s + p.uses, 0);
  const homeR = HOME_MIN + (HOME_MAX - HOME_MIN) * (1 - Math.exp(-(total / HOME_NAMES.length) / GROWTH));
  let rings = 0; // pre-size orbit for all projects so flights never shift its centre
  for (let cap = 0; cap < stars.length; rings++) cap += ORBIT_FIRST + ORBIT_STEP * rings;
  const orbitR = Math.max(110, ORBIT_CORE + ORBIT_GAP * rings + 38);
  // Extra clearance absorbs the slow home sway so the >=420 gap always holds.
  const dist = homeCompassDistance(homeR, orbitR, 420 + SWAY_CLEAR_MARGIN);
  return {
    homes: HOME_DIRS.map((d) => ({ x: d.x * dist, y: d.y * dist })), orbit: { x: 0, y: 0 },
    homeR, orbitR, arms: 2, twist: 2.6, squash: 0.78, homeTilt: -0.32, orbitTilt: 0.38, portrait,
  };
}
function boundsOf(L: Layout): Bounds {
  const hw = L.homeR * 1.02, hh = L.homeR * L.squash * 1.06;
  const ow = L.orbitR * 1.06, oh = L.orbitR * 0.86 * 1.06;
  let x0 = L.orbit.x - ow, x1 = L.orbit.x + ow, y0 = L.orbit.y - oh, y1 = L.orbit.y + oh;
  for (const h of L.homes) {
    x0 = Math.min(x0, h.x - hw); x1 = Math.max(x1, h.x + hw); y0 = Math.min(y0, h.y - hh); y1 = Math.max(y1, h.y + hh);
  }
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 + 96 };
}
function cloneLayout(L: Layout): Layout {
  return { ...L, homes: L.homes.map((h) => ({ ...h })), orbit: { ...L.orbit } };
}
class Engine {
  private stars = new Map<string, Star>(); private order: Star[] = []; private slots: Star[] = []; private waves: Wave[] = [];
  private layout: Layout = layoutOf([], false); private layoutView: Layout = cloneLayout(this.layout);
  private bounds: Bounds = boundsOf(this.layout); private boundsView: Bounds = boundsOf(this.layoutView);
  private layoutInit = false; private layoutSettled = false; private viewSettling = true;
  private time = 0; private zoom = 1; private zoomGoal = 1; private panX = 0; private panY = 0;
  private followId: string | null = null;
  private focusTween: { fromZoom: number; fromPan: Vec; elapsed: number; dur: number } | null = null;
  private w = 1; private h = 1; private dpr = 1; private last = 0; private raf = 0;
  private paintAccum = 0; private fpsTier: FpsTier = 60; private fpsCap: FpsTier = 60;
  private drawAvgMs = 0; private gapAvgMs = 0; private fpsSamples = 0; private fpsCooldown = 0;
  private safeBox: { w: number; h: number; cx: number; cy: number } | null = null;
  private homeCounts = [0, 0, 0, 0]; private orbitCount = 0;
  private alive = true; private palette: Palette; private dark = true; private reduced = false;
  private drag: { id: number; x: number; y: number; px: number; py: number; moved: boolean } | null = null;
  private selected: string | null = null; private highlight: Set<string> | null = null;
  private dust: Dust[] = []; private meteors: Meteor[] = [];
  private pointerTrail: { x: number; y: number; age: number; life: number; size: number }[] = [];
  private particles: MotionParticle[] = [];
  private lastTrailAt = 0; private seq = 0; private lastView = -1;
  private backdrop: HTMLCanvasElement | null = null; private backdropKey = "";
  private orbCaches = createOrbSpriteCaches(); private haze = new Map<string, HTMLCanvasElement>();
  private coreSprites = new Map<string, HTMLCanvasElement>();
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly ctx: CanvasRenderingContext2D,
    private readonly props: GalaxyCanvasProps,
    dark: boolean,
  ) {
    this.dark = dark;
    const cores = typeof navigator === "undefined" ? 8 : (navigator.hardwareConcurrency || 8);
    this.fpsCap = cores <= 2 ? 30 : 60; this.fpsTier = this.fpsCap;
    this.canvas.dataset.fps = String(this.fpsTier);
    this.palette = paletteOf(props.theme ?? "nebula", dark);
    this.seedDust();
    this.seedMeteors();
    this.resize();
    this.invalidate();
  }
  private clearCaches() {
    this.backdrop = null; this.backdropKey = "";
    clearOrbSpriteCaches(this.orbCaches); this.haze.clear(); this.coreSprites.clear();
  }
  setPalette(theme: string | undefined, dark: boolean) {
    if (dark !== this.dark) this.clearCaches();
    this.dark = dark;
    this.palette = paletteOf(theme ?? "nebula", dark);
    this.recolor(true);
    this.invalidate();
  }
  /** Harmonise each planet's hue with its galaxy; domain changes wait until arrival. */
  private recolor(immediate = false) {
    for (const s of this.stars.values()) {
      const ref = (s.satelliteOf ? this.stars.get(s.satelliteOf) : s) ?? s;
      const key = `${ref.target}:${ref.homePort}`;
      const base = s.unrecognized ? mix(this.starColor(s), this.palette.dim, 0.45) : this.starColor(s);
      const want = domainHarmony(base, domainOf(ref.target, ref.homePort), s.hueVar);
      if (s.bodyDomain !== key) {
        s.bodyFrom = s.body || want; s.bodyTo = want; s.bodyDomain = key;
        s.bodyBlend = immediate || !s.bodyDomain ? 1 : 0; s.body = s.bodyBlend === 1 ? want : s.bodyFrom;
      } else if (immediate) { s.body = want; s.bodyFrom = want; s.bodyTo = want; s.bodyBlend = 1; }
    }
  }
  setReduced(v: boolean) {
    this.reduced = v;
    if (v) {
      this.zoomGoal = this.zoom; this.particles = [];
      for (const s of this.order) s.track = [];
      this.invalidate();
    }
  }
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
    const satellites = resolveSatellites(projects);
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
          color: "other", unrecognized: isUnrecognized(p.type), radius: 11.2, heat: 0.5, arm: 0, u: 0.5, jitterA: 0, jitterR: 0, avoid: 0,
          homeAngle: 0, homeU: 0.5, homeAngleGoal: 0, homeUGoal: 0.5, homeSlotAssigned: false, homePort: homePortOf(p.id),
          ring: 0, ringGoal: 0, phase: 0, phaseGoal: 0, slotAssigned: false, seq: 0, target, enabled: p.enabled !== false,
          pos: { x: 0, y: 0 }, from: { x: 0, y: 0 }, ctrl: { x: 0, y: 0 }, dest: { x: 0, y: 0 },
          dest0: { x: 0, y: 0 }, origin: { x: 0, y: 0 }, tangentPt: { x: 0, y: 0 },
          ft: 0, fdur: 1, spin: 0, swing: 0, retreat: 0, flying: false,
          flightPhase: "idle", spinAngle: 0, spinFrom: { x: 0, y: 0 },
          spinTarget: "home", spinHome: "home",
          flash: 0, appear: 0, body: "", track: [], trackAt: 0, trackDist: 0, partAt: 0, lastPos: { x: 0, y: 0 },
          satelliteOf: satellites.get(p.id) ?? null, moonIndex: 0, moonCount: 1, moonSeed: hash(p.id, "moon"), hostPos: null,
          style: orbStyleOf(p.id), hueVar: 0, decorSeed: hash(p.id, "decor"), moonlets: 0,
          bodyFrom: "", bodyTo: "", bodyBlend: 1, bodyDomain: "",
        };
        this.stars.set(p.id, s);
        fresh.push(s);
      }
      s.state = state; s.name = p.name; s.group = p.group ?? ""; s.type = p.type ?? ""; s.homePort = homePortOf(p.id);
      s.satelliteOf = satellites.get(p.id) ?? null;
      s.uses = uses; s.score = score; s.enabled = p.enabled !== false;
      s.unrecognized = isUnrecognized(p.type);
      const kind = String(p.flavor || p.type || "").toLowerCase();
      const type = String(p.type ?? "").toLowerCase();
      s.color = kind === "backend" || kind === "boot" || kind === "tomcat" ? "boot"
        : kind === "frontend" || kind === "uniapp" || type === "web" ? "web"
        : type === "webroot" ? "webroot" : "other";
      // Asteroids stay muted but clickable so their type can be configured.
      s.radius = s.unrecognized
        ? clamp(6.72 + 2.6133 * Math.log2(1 + uses), 6.72, 15.68)
        : clamp(11.2 + 4.48 * Math.log2(1 + uses), 11.2, 34.35);
      s.heat = clamp(0.4 + score / 14, 0.4, 1);
      s.jitterA = (hash(p.id, "a") - 0.5) * 0.66;
      s.jitterR = (hash(p.id, "r") - 0.5) * 0.20;
      // Never re-launch a star already flying; promote a confirmed spin-up.
      if (!s.satelliteOf) {
        if (s.flightPhase === "spinning" && s.spinTarget === target) {
          pendingFlights.push([s, target]);
        } else if (s.target !== target && !s.flying) {
          if (target === "orbit") s.seq = ++this.seq; else s.seq = 0;
          pendingFlights.push([s, target]);
        }
      }
      seen.add(p.id);
    }
    for (const id of [...this.stars.keys()]) if (!seen.has(id)) this.stars.delete(id);
    // Size moons relative to their host and spread siblings evenly around it.
    const siblings = new Map<string, string[]>();
    for (const [sat, host] of satellites) {
      const list = siblings.get(host) ?? [];
      list.push(sat);
      siblings.set(host, list);
    }
    for (const list of siblings.values()) {
      list.sort((a, b) => a.localeCompare(b));
      list.forEach((id, i) => {
        const s = this.stars.get(id);
        if (s) { s.moonIndex = i; s.moonCount = list.length; }
      });
    }
    for (const s of this.stars.values()) {
      s.moonSeed = hash(s.id, "moon");
      s.decorSeed = hash(s.id, "decor");
      s.style = s.unrecognized ? 1 : orbStyleOf(s.id);
      s.hueVar = (Math.round(hash(s.id, "hue") * 4) - 2) * 0.5;
      s.moonlets = s.decorSeed > 0.56 ? (s.decorSeed > 0.84 ? 2 : 1) : 0;
      if (s.satelliteOf) {
        const host = this.stars.get(s.satelliteOf);
        if (host) s.radius = satelliteRadius(host.radius);
      }
    }
    const planets = [...this.stars.values()].filter((s) => !s.satelliteOf);
    this.slots = planets;
    const groups = new Map<string, Star[]>();
    for (const s of planets) {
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
    this.layout = layoutOf(planets, this.w / this.h < 0.85);
    this.bounds = boundsOf(this.layout);
    // First paint snaps; later relayouts ease in frame() via layoutView.
    if (!this.layoutInit) {
      this.layoutView = cloneLayout(this.layout);
      this.boundsView = boundsOf(this.layoutView);
      this.layoutInit = true;
    }
    // Reserve destination slots before computing flight paths.
    const desired = new Map(pendingFlights);
    const wantOf = (s: Star) => desired.get(s) ?? s.target;
    for (const s of planets) {
      if (wantOf(s) === "home") s.slotAssigned = false;
      else s.homeSlotAssigned = false;
    }
    const orbitStars = planets.filter((s) => wantOf(s) === "orbit");
    const homeStars = planets.filter((s) => wantOf(s) === "home");
    allocateOrbitSlots(orbitStars);
    for (let port = 0; port < HOME_NAMES.length; port++) {
      allocateHomeSlots(homeStars.filter((s) => s.homePort === port), this.layout);
    }
    for (const s of fresh) {
      if (s.satelliteOf) continue;
      const p = this.slotOf(s);
      s.pos = p; s.from = { ...p }; s.dest = { ...p }; s.dest0 = { ...p }; s.origin = { ...p }; s.lastPos = { ...p };
    }
    for (const [s, target] of pendingFlights) this.launch(s, target);
    for (const s of planets.filter((s) => s.target === "home").sort((a, b) => b.radius - a.radius)) {
      s.avoid = 0;
      if (s.flying) continue;
      s.pos = this.slotOf(s);
    }
    this.order = [...this.stars.values()];
    this.placeSatellites();
    for (const s of this.order) if (s.track.length === 0) s.lastPos = { ...s.pos };
    this.recolor();
    this.homeCounts = HOME_NAMES.map((_, p) => this.slots.filter((s) => s.target === "home" && s.homePort === p).length);
    this.orbitCount = this.slots.filter((s) => s.target === "orbit").length;
    this.invalidate();
  }
  /** Moons occupy no slot of their own: they orbit their host's live position,
   *  so a host launch/recall carries its satellites along automatically. */
  private placeSatellites() {
    for (const s of this.order) {
      if (!s.satelliteOf) { s.hostPos = null; continue; }
      const host = this.stars.get(s.satelliteOf);
      if (!host) { s.satelliteOf = null; s.hostPos = null; continue; }
      s.hostPos = host.pos;
      s.pos = satelliteOrbit({ ...host.pos, radius: host.radius }, { index: s.moonIndex, count: s.moonCount, seed: s.moonSeed }, this.time);
    }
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
    this.zoomGoal = clamp(FOCUS_ZOOM, ZOOM_MIN, ZOOM_MAX);
    if (this.reduced) {
      this.zoom = this.zoomGoal;
      const k = this.k();
      this.panX = (this.boundsView.cx - s.pos.x) * k;
      this.panY = (this.boundsView.cy - s.pos.y) * k;
    } else {
      this.focusTween = { fromZoom: this.zoom, fromPan: { x: this.panX, y: this.panY }, elapsed: 0, dur: 0.9 };
    }
    this.invalidate();
  }
  /** Stop following the focused star (called when selection is cleared). */
  unfollow() { this.followId = null; this.focusTween = null; this.canvas.dataset.follow = ""; }
  zoomLevel() { return this.zoom; }
  fps() { return this.fpsTier; }
  private applyFpsTier(next: FpsTier) {
    if (next === this.fpsTier) return;
    this.fpsTier = next; this.canvas.dataset.fps = String(next);
    this.drawAvgMs = 0; this.gapAvgMs = 0; this.fpsSamples = 0; this.fpsCooldown = 2;
  }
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
    if (this.safeBox) return this.safeBox;
    const l = Math.min(56, this.w * 0.4), r = Math.min(72, this.w * 0.4);
    const t = Math.min(82, this.h * 0.34), b = Math.min(150, this.h * 0.34);
    return (this.safeBox = { w: Math.max(120, this.w - l - r), h: Math.max(120, this.h - t - b), cx: l + (this.w - l - r) / 2, cy: t + (this.h - t - b) / 2 });
  }
  private kTrue(zoom: number) {
    const s = this.safe();
    return Math.max(0.05, Math.min(2.6, Math.min(s.w / this.boundsView.w, s.h / this.boundsView.h)) * zoom);
  }
  private k() { return this.kTrue(this.zoom); }
  private origin() { const k = this.k(), s = this.safe(); return { x: s.cx + this.panX - this.boundsView.cx * k, y: s.cy + this.panY - this.boundsView.cy * k }; }
  private screen(v: Vec) { const o = this.origin(), k = this.k(); return { x: o.x + v.x * k, y: o.y + v.y * k }; }
  private hit(x: number, y: number): Star | null {
    return hitStar(this.order, (v) => this.screen(v), this.k(), x, y);
  }
  private seedDust() {
    const rnd = mulberry32(20261218);
    this.dust = Array.from({ length: 460 }, (_, i) => ({
      x: rnd(), y: rnd(), r: 0.4 + rnd() * 1.3, a: 0.18 + rnd() * 0.55,
      sp: 0.4 + rnd() * 1.6, ph: rnd() * TAU, layer: i % 4 === 0 ? 1 : 0,
    }));
  }
  private seedMeteors() {
    const rnd = mulberry32(778899);
    this.meteors = Array.from({ length: 8 * 15 }, (_, i) => {
      const verts = 5 + Math.floor(rnd() * 3);
      return {
        ring: Math.floor(i / 15), th: rnd() * TAU, r: (rnd() - 0.5) * 42,
        sp: (0.018 + rnd() * 0.028) * (rnd() < 0.5 ? -1 : 1),
        size: 1.6 + rnd() * 3.6, spin: rnd() * TAU,
        shape: Array.from({ length: verts }, () => 0.62 + rnd() * 0.62),
      };
    });
  }
  /** Live home centre: a tiny deterministic tangential sway (<= 30°, 60–120 s
   *  period) around the base direction. Everything derived from it — slots,
   *  hit-testing, focus, labels — stays aligned automatically. */
  private homeCenter(port: number): Vec {
    const L = this.layoutView, base = homeBase(L, port);
    const a = homeSway(port, this.time, this.reduced);
    if (!a) return base;
    const dx = base.x - L.orbit.x, dy = base.y - L.orbit.y, c = Math.cos(a), s = Math.sin(a);
    return { x: L.orbit.x + dx * c - dy * s, y: L.orbit.y + dx * s + dy * c };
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
    const home = this.homeCenter(s.homePort);
    return { x: home.x + x * Math.cos(L.homeTilt) - y * Math.sin(L.homeTilt), y: home.y + x * Math.sin(L.homeTilt) + y * Math.cos(L.homeTilt) };
  }
  private tangentAt(center: Vec, pos: Vec): Vec {
    const rx = pos.x - center.x, ry = pos.y - center.y, len = Math.hypot(rx, ry) || 1;
    return { x: -ry / len, y: rx / len };
  }
  beginSpin(id: string, target: "home" | "orbit") {
    const s = this.stars.get(id);
    if (!s || s.flying || this.reduced || s.satelliteOf) return;
    s.flightPhase = "spinning"; s.spinFrom = { ...s.pos }; s.spinAngle = 0;
    s.flying = true; s.ft = 0; s.fdur = 2.6;
    s.spinTarget = target; s.spinHome = s.target;
    s.dest = { ...s.pos }; s.dest0 = { ...s.pos }; s.origin = { ...s.pos };
    this.invalidate();
  }
  holdSpin(id: string) {
    const s = this.stars.get(id);
    if (!s || s.flightPhase !== "spinning") return;
    if (s.fdur - s.ft < 2) s.fdur = s.ft + 2.6;
    this.invalidate();
  }
  private launch(s: Star, target: "home" | "orbit") {
    if (s.flightPhase === "spinning") {
      s.flightPhase = "transfer"; s.ft = 0;
      const h = this.homeCenter(s.homePort);
      s.fdur = this.reduced ? 0 : clamp(4.2 + Math.hypot(this.layoutView.orbit.x - h.x, this.layoutView.orbit.y - h.y) / 320, 5.2, 7.2);
      s.from = { ...s.pos }; s.target = target; s.dest = this.slotOf(s, s.fdur);
      return;
    }
    const interrupted = s.flying, L = this.layoutView;
    const leavingCenter = s.target === "orbit" ? L.orbit : this.homeCenter(s.homePort);
    const tangent = this.tangentAt(leavingCenter, s.pos);
    s.target = target;
    if (interrupted) {
      s.dest0 = { ...s.pos }; s.dest = { ...s.origin };
      s.ctrl = { x: (s.pos.x + s.origin.x) / 2, y: (s.pos.y + s.origin.y) / 2 };
      s.tangentPt = { ...s.pos }; s.retreat = 0.001;
      s.fdur = Math.max(s.fdur, s.ft + 1.8); s.flying = true;
      return;
    }
    const from = { ...s.pos };
    s.origin = from; s.ft = 0; s.spin = 0; s.retreat = 0;
    s.fdur = this.reduced ? 0 : clamp(2.8 + Math.hypot((this.slotOf(s, 5).x - from.x), (this.slotOf(s, 5).y - from.y)) / 340, 3.4, 5.2);
    s.dest = this.slotOf(s, s.fdur); s.dest0 = { ...s.dest };
    const dx = s.dest.x - from.x, dy = s.dest.y - from.y, dist = Math.hypot(dx, dy) || 1;
    const boost = clamp(dist * 0.3, 70, 190);
    s.tangentPt = { x: from.x + tangent.x * boost, y: from.y + tangent.y * boost };
    s.from = from;
    s.ctrl = { x: s.tangentPt.x + (s.dest.x - s.tangentPt.x) * 0.35, y: s.tangentPt.y + (s.dest.y - s.tangentPt.y) * 0.35 };
    s.swing = clamp(dist * 0.16, 24, 80); s.flying = true;
    if (target === "orbit") s.flash = 1;
  }
  private wave(x: number, y: number, color: string) {
    if (this.reduced) return;
    this.waves.push({ x, y, t: 0, dur: 0.7, r: 54, color });
    if (this.waves.length > 40) this.waves.shift();
  }
  /** Two separate movement layers: short-lived particles emitted while moving,
   *  and a sparse world-space track that lingers for 60 s before fading out. */
  private emitMotion(dt: number) {
    // Initial layout/slot easing is camera settling, not a real star flight.
    if (this.viewSettling) { for (const s of this.order) { s.lastPos = { ...s.pos }; s.track = []; s.trackDist = 0; } this.particles = []; return; }
    let total = 0;
    for (const s of this.order) total += s.track.length;
    for (const s of this.order) {
      const dx = s.pos.x - s.lastPos.x, dy = s.pos.y - s.lastPos.y;
      const moved = Math.hypot(dx, dy), flying = s.flying;
      const speed = moved / Math.max(dt, 1e-3);
      s.trackDist += moved;
      if (speed > 0.5 && this.time - s.partAt >= (flying ? 0.045 : 0.16)) {
        s.partAt = this.time;
        const nx = moved > 1e-4 ? dx / moved : 1, ny = moved > 1e-4 ? dy / moved : 0;
        for (let i = 0; i < (flying ? 2 : 1) && this.particles.length < PARTICLE_GLOBAL_MAX; i++) {
          const spread = (Math.random() - 0.5) * (flying ? 2.2 : 1.4);
          this.particles.push({
            x: s.pos.x - nx * s.radius * 0.5 + (Math.random() - 0.5) * s.radius * 0.6,
            y: s.pos.y - ny * s.radius * 0.5 + (Math.random() - 0.5) * s.radius * 0.6,
            vx: -nx * speed * (0.12 + Math.random() * 0.18) - ny * spread,
            vy: -ny * speed * (0.12 + Math.random() * 0.18) + nx * spread,
            age: 0, life: flying ? 0.75 + Math.random() * 0.5 : 0.5 + Math.random() * 0.35,
            size: Math.max(1.1, s.radius * (flying ? 0.22 : 0.13)) * (0.7 + Math.random() * 0.7),
            color: s.body, spark: Math.random() < (flying ? 0.45 : 0.2),
          });
        }
      }
      const w = flying ? 1 : 0.55;
      if (s.trackDist > (flying ? 12 : 16) && this.time - s.trackAt >= (flying ? 0.2 : 0.5)) {
        s.trackAt = this.time; s.trackDist = 0;
        total = appendTrack(s.track, s.pos.x, s.pos.y, this.time, w * (0.7 + 0.3 * s.heat), total);
      }
      s.lastPos.x = s.pos.x; s.lastPos.y = s.pos.y;
    }
    stepParticles(this.particles, dt, () => true);
  }
  private invalidate() {
    if (!this.alive || this.raf) return;
    this.raf = requestAnimationFrame(this.frame);
  }
  private frame = (now: number) => {
    this.raf = 0;
    if (!this.alive) return;
    const gap = this.last ? now - this.last : 0;
    const dt = clamp(gap / 1000, 0, 0.05);
    this.last = now;
    let active = false;
    if (!this.reduced) {
      this.time += dt;
      if (!this.focusTween && Math.abs(this.zoom - this.zoomGoal) > 0.001) {
        this.zoom += (this.zoomGoal - this.zoom) * Math.min(1, dt * 12);
        active = true;
      } else if (!this.focusTween) this.zoom = this.zoomGoal;
    } else this.zoom = this.zoomGoal;
    // Ease layoutView toward the target so a ring-count change never snaps.
    if (this.layoutInit) {
      const V = this.layoutView, T = this.layout;
      const blend = this.reduced ? 1 : Math.min(1, dt * 6);
      const near = (a: number, b: number) => Math.abs(a - b) < 0.05;
      const settled = near(V.orbit.x, T.orbit.x) && near(V.orbit.y, T.orbit.y) &&
        near(V.homeR, T.homeR) && near(V.orbitR, T.orbitR) &&
        V.homes.every((h, i) => near(h.x, T.homes[i].x) && near(h.y, T.homes[i].y));
      this.layoutSettled = settled;
      V.arms = T.arms; V.twist = T.twist; V.squash = T.squash;
      V.orbitTilt = T.orbitTilt; V.homeTilt = T.homeTilt; V.portrait = T.portrait;
      V.orbit.x = settled ? T.orbit.x : V.orbit.x + (T.orbit.x - V.orbit.x) * blend;
      V.orbit.y = settled ? T.orbit.y : V.orbit.y + (T.orbit.y - V.orbit.y) * blend;
      V.homeR = settled ? T.homeR : V.homeR + (T.homeR - V.homeR) * blend;
      V.orbitR = settled ? T.orbitR : V.orbitR + (T.orbitR - V.orbitR) * blend;
      V.homes.forEach((h, i) => {
        h.x = settled ? T.homes[i].x : h.x + (T.homes[i].x - h.x) * blend;
        h.y = settled ? T.homes[i].y : h.y + (T.homes[i].y - h.y) * blend;
      });
      this.boundsView = settled ? this.bounds : boundsOf(V);
      if (!settled) active = true;
    }
    const slotBlend = this.reduced ? 1 : Math.min(1, dt * 3.2);
    for (const s of this.slots) {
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
    if (this.viewSettling && this.layoutSettled && this.slots.every((s) =>
      Math.abs(angleDelta(s.phase, s.phaseGoal)) + Math.abs(s.ringGoal - s.ring) +
      Math.abs(angleDelta(s.homeAngle, s.homeAngleGoal)) + Math.abs(s.homeUGoal - s.homeU) < 1e-3)) {
      this.viewSettling = false; for (const s of this.order) { s.lastPos = { ...s.pos }; s.track = []; }
    }
    for (const s of this.order) {
      if (s.flying) {
        if (this.reduced) { s.flying = false; s.pos = { ...s.dest }; }
        else {
          s.ft += dt;
          const raw = clamp(s.ft / s.fdur, 0, 1);
          if (s.flightPhase === "spinning") {
            const L = this.layoutView;
            let center: Vec = L.orbit;
            let best = Math.hypot(s.spinFrom.x - L.orbit.x, s.spinFrom.y - L.orbit.y);
            for (let port = 0; port < HOME_NAMES.length; port++) {
              const h = this.homeCenter(port);
              const d = Math.hypot(s.spinFrom.x - h.x, s.spinFrom.y - h.y);
              if (d < best) { best = d; center = h; }
            }
            const dx = s.spinFrom.x - center.x, dy = s.spinFrom.y - center.y, r = Math.hypot(dx, dy) || 1;
            const angle = Math.atan2(dy, dx) + raw * TAU;
            s.pos = { x: center.x + Math.cos(angle) * r, y: center.y + Math.sin(angle) * r };
            s.spin = angle;
            if (s.ft >= s.fdur) { s.flightPhase = "failed"; s.ft = 0; s.fdur = 0.7; s.spinFrom = { ...s.pos }; }
            active = true;
          } else if (s.flightPhase === "failed") {
            const t = ease(raw);
            s.pos = { x: s.spinFrom.x + (s.origin.x - s.spinFrom.x) * t, y: s.spinFrom.y + (s.origin.y - s.spinFrom.y) * t };
            s.spin = raw * Math.PI;
            if (s.ft >= s.fdur) { s.flying = false; s.flightPhase = "idle"; s.spin = 0; s.pos = this.slotOf(s); }
            active = true;
          } else {
          const t = raw, u = 1 - t, dest = this.slotOf(s, Math.max(0, s.fdur - s.ft));
          const p0 = s.from, p3 = dest, dx = p3.x - p0.x, dy = p3.y - p0.y, dist = Math.hypot(dx, dy) || 1;
          const nx = -dy / dist, ny = dx / dist, lift = Math.min(dist * 0.38, 240);
          const p1 = { x: p0.x + dx * 0.22 + nx * lift, y: p0.y + dy * 0.22 + ny * lift };
          const p2 = { x: p0.x + dx * 0.78 + nx * lift * 0.7, y: p0.y + dy * 0.78 + ny * lift * 0.7 };
          const uu = u * u, tt = t * t;
          let x = uu * u * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + tt * t * p3.x;
          let y = uu * u * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + tt * t * p3.y;
          if (s.swing > 0) {
            const env = Math.sin(Math.PI * Math.min(1, t / 0.3)) * (1 - t), a = t * TAU * 1.15;
            x += Math.cos(a) * s.swing * env;
            y += Math.sin(a) * s.swing * env * 0.7;
          }
          s.pos = { x, y }; s.spin = t * TAU;
          if (s.ft >= s.fdur) {
            s.flying = false; s.flightPhase = "idle"; s.spin = 0; s.pos = this.slotOf(s);
            this.wave(s.pos.x, s.pos.y, s.body);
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
    this.placeSatellites();
    if (!this.reduced) this.emitMotion(dt);
    if (this.focusTween) {
      const f = this.followId ? this.stars.get(this.followId) : null;
      const t = clamp(this.focusTween.elapsed / this.focusTween.dur, 0, 1);
      const ease = focusEase(t);
      this.zoom = this.focusTween.fromZoom + (this.zoomGoal - this.focusTween.fromZoom) * ease;
      if (f) {
        const k = this.k();
        const tx = (this.boundsView.cx - f.pos.x) * k;
        const ty = (this.boundsView.cy - f.pos.y) * k;
        this.panX = this.focusTween.fromPan.x + (tx - this.focusTween.fromPan.x) * ease;
        this.panY = this.focusTween.fromPan.y + (ty - this.focusTween.fromPan.y) * ease;
      }
      this.focusTween.elapsed += dt;
      if (t >= 1) { this.zoom = this.zoomGoal; this.focusTween = null; }
      active = true;
    } else if (this.followId) {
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
    this.advanceBodyColors(dt);
    this.paintAccum += dt;
    if (this.paintAccum >= 0.9 / this.fpsTier || this.reduced) {
      this.paintAccum = 0;
      const t0 = performance.now();
      this.draw();
      const cost = performance.now() - t0;
      if (!this.reduced && gap > 0 && gap < 250) {
        this.drawAvgMs = this.drawAvgMs ? this.drawAvgMs * 0.85 + cost * 0.15 : cost;
        this.gapAvgMs = this.gapAvgMs ? this.gapAvgMs * 0.85 + gap * 0.15 : gap;
        if (++this.fpsSamples >= 8) { this.fpsSamples = 0;
          if (this.fpsCooldown > 0) this.fpsCooldown--;
          else this.applyFpsTier(chooseFpsTier(this.drawAvgMs, this.fpsTier, this.fpsCap, this.gapAvgMs)); }
      }
    }
    if (Math.round(this.zoom * 100) !== this.lastView) { this.lastView = Math.round(this.zoom * 100); this.props.onView?.(this.zoom); }
    if (!this.reduced && !document.hidden) this.invalidate();
    else if (active && !this.reduced) this.invalidate();
  };
  /** Blend into the destination hue only near that galaxy, over 0.8s. */
  private advanceBodyColors(dt: number) {
    for (const s of this.stars.values()) {
      if (s.bodyBlend >= 1 || !s.bodyFrom) continue;
      const L = this.layout, c = s.target === "orbit" ? L.orbit : this.homeCenter(s.homePort);
      const R = (s.target === "orbit" ? L.orbitR : L.homeR) * 1.15;
      if (s.flying && Math.hypot(s.pos.x - c.x, s.pos.y - c.y) > R) continue;
      s.bodyBlend = Math.min(1, s.bodyBlend + dt / 0.8);
      s.body = mix(s.bodyFrom, s.bodyTo, focusEase(s.bodyBlend));
      if (s.bodyBlend >= 1) this.invalidate();
    }
  }
  private backdropMargin() {
    return Math.max(140, Math.round(Math.max(this.w, this.h) * 0.24));
  }
  private bakeBackdrop() {
    const margin = this.backdropMargin();
    const key = `${this.w}x${this.h}|${margin}|${this.dark}|${this.palette.bg0}|${this.palette.nebula.join(",")}`;
    if (this.backdrop && key === this.backdropKey) return;
    this.backdropKey = key;
    const W = Math.max(1, Math.ceil((this.w + margin * 2) / 2)), H = Math.max(1, Math.ceil((this.h + margin * 2) / 2));
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d");
    if (!g) return;
    const P = this.palette, M = margin / 2, VW = this.w / 2, VH = this.h / 2;
    const bg = g.createRadialGradient(M + VW * 0.5, M + VH * 0.42, 0, M + VW * 0.5, M + VH * 0.5, Math.max(W, H) * 0.78);
    bg.addColorStop(0, P.bg2); bg.addColorStop(0.5, P.bg1); bg.addColorStop(1, P.bg0);
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const col = (c: number, lighten: number) => this.dark ? P.nebula[c] : mix(P.nebula[c], "#ffffff", lighten);
    const clouds = [
      { x: 0.28, y: 0.34, r: 0.62, c: 0, a: 0.22 }, { x: 0.74, y: 0.58, r: 0.7, c: 1, a: 0.18 },
      { x: 0.52, y: 0.2, r: 0.5, c: 2, a: 0.15 }, { x: 0.4, y: 0.74, r: 0.56, c: 1, a: 0.14 },
      { x: 0.86, y: 0.28, r: 0.46, c: 0, a: 0.15 }, { x: 0.14, y: 0.66, r: 0.44, c: 2, a: 0.12 },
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
      const factor = d.layer ? 0.55 : 0.28;
      const ox = this.panX * factor, oy = this.panY * factor;
      const x = (((d.x * this.w - ox) % this.w) + this.w) % this.w;
      const y = (((d.y * this.h - oy) % this.h) + this.h) % this.h;
      const twinkle = this.reduced ? d.a : d.a * (0.68 + 0.32 * Math.sin(t * d.sp + d.ph));
      c.globalAlpha = (this.dark ? twinkle * 0.78 : twinkle * 0.55) * (d.layer ? 1 : 0.85);
      const s = d.r * (d.layer ? 2.4 : 2);
      c.fillRect(x - d.r, y - d.r, s, s);
    }
    c.globalAlpha = 1;
  }
  private hazeSprite(which: "home" | "orbit", port = 0): HTMLCanvasElement {
    const L = this.layout, P = this.palette, D = domainOf(which, port);
    const R = Math.round(which === "home" ? L.homeR : L.orbitR);
    const key = `${this.dark ? "d" : "l"}|${which}|${port}|${R}|${D.core}|${D.style}|${P.arm}`;
    const hit = this.haze.get(key);
    if (hit) return hit;
    const c = bakeDomainHaze(which, port, R, this.orbitRings(), this.dark, P.arm, P.dust, D);
    this.haze.set(key, c);
    if (this.haze.size > 8) this.haze.delete(this.haze.keys().next().value || "");
    return c;
  }
  private coreLight(x: number, y: number, r: number, color: string, alpha = 1) {
    const key = `${this.dark ? "d" : "l"}|${color}`;
    let sprite = this.coreSprites.get(key);
    if (!sprite) {
      sprite = document.createElement("canvas"); sprite.width = 128; sprite.height = 128;
      const g = sprite.getContext("2d");
      if (g) {
        const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
        grd.addColorStop(0, rgba("#ffffff", this.dark ? 0.85 : 0.55));
        grd.addColorStop(0.18, rgba(color, this.dark ? 0.65 : 0.38));
        grd.addColorStop(0.6, rgba(color, this.dark ? 0.12 : 0.07));
        grd.addColorStop(1, rgba(color, 0));
        g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
      }
      this.coreSprites.set(key, sprite);
    }
    const c = this.ctx;
    c.save(); c.globalAlpha = alpha; c.globalCompositeOperation = this.dark ? "lighter" : "source-over";
    c.drawImage(sprite, x - r, y - r, r * 2, r * 2);
    c.restore();
  }
  private orbitRings() {
    let rings = 0;
    for (let cap = 0; cap < this.slots.length; rings++) cap += ORBIT_FIRST + ORBIT_STEP * rings;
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
  private drawGalaxy(which: "home" | "orbit", port = 0) {
    const c = this.ctx, P = this.palette, L = this.layoutView, k = this.k(), D = domainOf(which, port);
    const center = which === "home" ? this.homeCenter(port) : L.orbit;
    const R = (which === "home" ? L.homeR : L.orbitR) * k;
    const squash = which === "home" ? L.squash : 0.86;
    const tilt = which === "home" ? L.homeTilt + port * 0.52 + this.time * D.spin : L.orbitTilt + this.time * D.spin;
    const p = this.screen(center);
    c.save();
    c.translate(p.x, p.y); c.rotate(tilt); c.scale(R, R * squash);
    c.globalCompositeOperation = this.dark ? "lighter" : "multiply";
    c.globalAlpha = which === "home" ? 1 : clamp(0.4 + this.slots.length * 0.2, 0.4, 1);
    c.drawImage(this.hazeSprite(which, port), -1, -1, 2, 2);
    c.restore();
    c.globalAlpha = 1; c.globalCompositeOperation = "source-over";
    // Wide soft light fog + a gently breathing core glow in the domain's hue.
    const pulse = this.reduced ? 1 : 0.94 + 0.06 * Math.sin(this.time * 0.65 + port * 1.4);
    this.coreLight(p.x, p.y, R * 1.04, D.outer, this.dark ? 0.12 : 0.06);
    const cr = clamp(R * D.coreR * 0.42, 8, 72) * pulse;
    if (D.style === "binary") {
      const ox = Math.cos(tilt) * R * 0.075, oy = Math.sin(tilt) * R * 0.075 * squash;
      this.coreLight(p.x - ox, p.y - oy, cr * 0.72, D.core);
      this.coreLight(p.x + ox, p.y + oy, cr * 0.72, D.core);
    } else this.coreLight(p.x, p.y, cr, D.core);
    c.globalAlpha = 0.9; c.fillStyle = P.text; c.font = `600 ${clamp(13 * k, 11, 18)}px ${FONT}`; c.textAlign = "center";
    c.fillText(which === "home" ? HOME_NAMES[port] : "在轨星系", p.x, p.y + R * squash + 26);
    c.globalAlpha = 0.6; c.fillStyle = P.dim; c.font = `${clamp(11 * k, 10, 14)}px ${FONT}`;
    const n = which === "orbit" ? this.orbitCount : this.homeCounts[port];
    c.fillText(n + " 颗恒星", p.x, p.y + R * squash + 44);
    c.globalAlpha = 1;
  }

  /** Direction from a planet toward the core that lights it. During a flight
   *  the inverse-square sum of all five cores hands the light over smoothly. */
  private lightAngle(s: Star): number {
    const L = this.layoutView, host = s.satelliteOf ? this.stars.get(s.satelliteOf) : s;
    const ref = host ?? s;
    const core = ref.target === "orbit" ? L.orbit : this.homeCenter(ref.homePort);
    let dx = core.x - s.pos.x, dy = core.y - s.pos.y;
    if (s.flying) {
      dx = 0; dy = 0;
      const lights = [...HOME_NAMES.map((_, port) => this.homeCenter(port)), L.orbit];
      for (const p of lights) {
        const ux = p.x - s.pos.x, uy = p.y - s.pos.y, d2 = ux * ux + uy * uy + 1e4;
        dx += ux / (d2 * Math.sqrt(d2)); dy += uy / (d2 * Math.sqrt(d2));
      }
    }
    return Math.hypot(dx, dy) > 1e-9 ? Math.atan2(dy, dx) : ORB_LIGHT_ANGLE;
  }
  private meteorPos(m: Meteor, t: number): Vec {
    const L = this.layoutView, a = m.th + t * m.sp, r = ORBIT_CORE + ORBIT_GAP * m.ring + m.r;
    const x = Math.cos(a) * r, y = Math.sin(a) * r * 0.86;
    return { x: L.orbit.x + x * Math.cos(L.orbitTilt) - y * Math.sin(L.orbitTilt),
      y: L.orbit.y + x * Math.sin(L.orbitTilt) + y * Math.cos(L.orbitTilt) };
  }
  private drawMeteors() {
    const c = this.ctx, k = this.k(), o = this.origin(), D = domainOf("orbit", 0);
    const t = this.reduced ? 0 : this.time, rings = this.orbitRings();
    for (const m of this.meteors) {
      if (m.ring >= rings) continue;
      const w = this.meteorPos(m, t), x = o.x + w.x * k, y = o.y + w.y * k;
      if (x < -8 || x > this.w + 8 || y < -8 || y > this.h + 8) continue;
      const s = Math.max(0.9, m.size * k), a = m.spin + t * m.sp * 2;
      const light = Math.atan2(this.layoutView.orbit.y - w.y, this.layoutView.orbit.x - w.x);
      c.fillStyle = rgba(D.outer, 0.5);
      c.strokeStyle = rgba(D.core, 0.28);
      c.lineWidth = Math.max(0.5, 0.6 * k);
      c.beginPath();
      let fx = 0, fy = 0;
      for (let i = 0; i < m.shape.length; i++) {
        const ang = a + (i / m.shape.length) * TAU, rr = s * m.shape[i];
        const px = x + Math.cos(ang) * rr, py = y + Math.sin(ang) * rr;
        if (i === 0) { fx = px; fy = py; c.moveTo(px, py); } else c.lineTo(px, py);
      }
      c.lineTo(fx, fy); c.fill(); c.stroke();
      c.fillStyle = rgba(D.core, 0.5);
      c.beginPath(); c.arc(x + Math.cos(light) * s * 0.45, y + Math.sin(light) * s * 0.45, Math.max(0.55, s * 0.32), 0, TAU); c.fill();
    }
  }
  /** Tiny decorative moonlets (0.16x host) — deliberately much smaller than
   *  real (辅) project satellites (0.45x), and never added to hit testing. */
  private drawMoonlets() {
    const c = this.ctx, t = this.reduced ? 0 : this.time, o = this.origin(), k = this.k();
    for (const s of this.order) {
      if (!s.moonlets || s.satelliteOf) continue;
      const light = this.lightAngle(s), col = s.body;
      for (let i = 0; i < s.moonlets; i++) {
        const r = (s.radius * 1.65 + 8) * ORB_SCALE + 12 + 14 * i;
        const a = s.decorSeed * TAU + i * Math.PI + t * (0.32 / Math.sqrt(r / 35));
        const wx = s.pos.x + Math.cos(a) * r, wy = s.pos.y + Math.sin(a) * r * 0.82;
        const x = o.x + wx * k, y = o.y + wy * k;
        if (x < -6 || x > this.w + 6 || y < -6 || y > this.h + 6) continue;
        const mr = Math.max(1.1, s.radius * 0.16 * ORB_SCALE * k);
        c.globalAlpha = 0.82 * s.appear;
        c.fillStyle = rgba(mix(col, "#080b16", 0.55), 1);
        c.beginPath(); c.arc(x, y, mr, 0, TAU); c.fill();
        c.fillStyle = rgba(mix(col, "#ffffff", 0.4), 0.8);
        c.beginPath(); c.arc(x + Math.cos(light) * mr * 0.35, y + Math.sin(light) * mr * 0.35, mr * 0.55, 0, TAU); c.fill();
      }
    }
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
        const color = s.body;
        const dim = !s.enabled && !isOrbit(s.state) ? 0.5 : 1;
        const x = o.x + s.pos.x * k, y = o.y + s.pos.y * k;
        const orb = starOrbRadius(r, k);
        const corona = s.style === 7 || s.style === 9 ? 1.4 : s.style === 0 || s.style === 3 ? 1.15 : 1;
        const gs = Math.min(r * (2.2 + 2.6 * s.heat) * corona * (1 + s.flash * 0.9) * k, Math.max(GLOW_MAX_PX, orb * 3.6));
        if (x < -gs || x > this.w + gs || y < -gs || y > this.h + gs) continue;
        const light = this.lightAngle(s);
        if (!s.unrecognized) {
          const gx = x + Math.cos(light) * orb * 0.16, gy = y + Math.sin(light) * orb * 0.16;
          c.globalCompositeOperation = this.dark ? "lighter" : "source-over";
          c.globalAlpha = Math.min(1, a * dim * (this.dark ? 0.18 + 0.36 * s.heat : 0.3 + 0.42 * s.heat) * corona);
          c.drawImage(glowSprite(this.orbCaches, color, this.dark), gx - gs, gy - gs, gs * 2, gs * 2);
        }
        c.globalCompositeOperation = "source-over";
        c.globalAlpha = a * dim;
        // Continuous rotation: the sphere is baked once, then rotated by the
        // exact light angle, so there is no 30° quantisation snap or reset.
        c.save(); c.translate(x, y); c.rotate(light - ORB_LIGHT_ANGLE);
        c.drawImage(orbSprite(this.orbCaches, color, this.dark, s.style), -orb, -orb, orb * 2, orb * 2);
        c.restore();
        c.globalAlpha = a;
        if (fade === 1) this.drawDecor(s, x, y, orb, k, t, color, labels);
      }
    }
    c.globalAlpha = 1; c.globalCompositeOperation = "source-over";
  }

  private drawDecor(s: Star, x: number, y: number, r: number, k: number, t: number, color: string, labels: Map<string, Vec>) {
    const c = this.ctx, P = this.palette, lw = 1 / k, st = s.state;
    if (s.style === 3 || s.style === 6 || (s.style === 0 && s.decorSeed > 0.72)) {
      paintRing(c, x, y, r, color, (s.decorSeed - 0.5) * 1.1, this.dark, c.globalAlpha);
    }
    if (s.flying) {
      c.strokeStyle = color; c.lineWidth = Math.max(1, r * 0.3); c.globalAlpha *= 0.7;
      c.beginPath(); c.arc(x, y, r * 2.0, s.spin, s.spin + TAU * 0.62); c.stroke();
      c.globalAlpha /= 0.7;
    }
    if (st === "running") {
      const rot = -0.4, rx = r * 1.9, ry = r * 1.9 * 0.62;
      c.strokeStyle = rgba(P.good, this.dark ? 0.3 : 0.55); c.lineWidth = lw;
      c.beginPath(); c.ellipse(x, y, rx, ry, rot, 0, TAU); c.stroke();
      if (!this.reduced) {
        const a = t * 1.5 + s.phase;
        const ex = Math.cos(a) * rx, ey = Math.sin(a) * ry;
        const px = x + ex * Math.cos(rot) - ey * Math.sin(rot), py = y + ex * Math.sin(rot) + ey * Math.cos(rot);
        c.fillStyle = P.good; c.beginPath(); c.arc(px, py, Math.max(1.3, r * 0.24), 0, TAU); c.fill();
      }
    } else if (st === "starting") {
      c.strokeStyle = rgba(P.warn, 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 7))); c.lineWidth = 1.5 * lw;
      c.beginPath(); c.arc(x, y, r * 2.0, 0, TAU); c.stroke();
    } else if (st === "conflict") {
      c.strokeStyle = rgba(P.bad, 0.9); c.lineWidth = 2 * lw;
      c.beginPath(); c.arc(x, y, r * (2.0 + 0.4 * Math.sin(t * 5)), 0, TAU); c.stroke();
    } else if (!s.enabled) {
      c.strokeStyle = rgba(P.dim, this.dark ? 0.55 : 0.75); c.lineWidth = lw;
      c.beginPath(); const rr = r * 1.7;
      for (let i = 0; i < 10; i++) { const a0 = (i / 10) * TAU; c.moveTo(x + Math.cos(a0) * rr, y + Math.sin(a0) * rr); c.arc(x, y, rr, a0, a0 + (TAU / 10) * 0.55); }
      c.stroke();
    }
    if (s.flash > 0) {
      c.globalAlpha = s.flash * 0.6; c.strokeStyle = P.accent; c.lineWidth = 2;
      c.beginPath(); c.arc(x, y, r * (1.8 + 3.2 * (1 - s.flash)), 0, TAU); c.stroke(); c.globalAlpha = 1;
    }
    if (s.id === this.selected) {
      c.globalAlpha = 1; c.strokeStyle = P.text; c.lineWidth = 1.5;
      c.beginPath(); c.arc(x, y, r * 2.3, 0, TAU); c.stroke(); c.globalAlpha = 1;
    }
    const place = labels.get(s.id);
    if (!s.unrecognized && place) {
      const label = s.name, fs = clamp(11 * k, 10, 14), dimmed = this.highlight && !this.highlight.has(s.id);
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
      c.drawImage(glowSprite(this.orbCaches, P.accent, this.dark), g.x - r * 4, g.y - r * 4, r * 8, r * 8);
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
    for (let port = 0; port < HOME_NAMES.length; port++) this.drawGalaxy("home", port);
    this.drawGalaxy("orbit");
    this.drawMeteors();
    this.drawMoonlets();
    const o = this.origin(), k = this.k(), screen = (v: Vec) => ({ x: o.x + v.x * k, y: o.y + v.y * k });
    for (const s of this.order) paintTrack(c, s.track, this.time, s.body, screen, k, this.dark);
    paintParticles(c, this.particles, this.orbCaches, this.dark, screen, k);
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
    this.backdropKey = ""; this.safeBox = null;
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
    unfollow: () => engine.current?.unfollow(), fps: () => engine.current?.fps() ?? 60,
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
