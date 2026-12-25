// The star map's three built-in palettes, carried over from project-console.
// A person picks one on the galaxy settings page; the choice is kept in the
// window so the next visit opens on the same sky.
import { harmonizeHue } from "./canvasMath";

export type GalaxyPaletteId = "nebula" | "mint" | "sunset";

const KEY = "galaxy.palette";

export const GALAXY_PALETTES: { id: GalaxyPaletteId; name: string; hint: string }[] = [
  { id: "nebula", name: "星云", hint: "靛蓝深空 · 青粉霓虹" },
  { id: "mint", name: "薄荷", hint: "墨绿实验舱 · 青柠荧光" },
  { id: "sunset", name: "日落汽水", hint: "紫红暮色 · 橘粉暖光" },
];

export function isGalaxyPaletteId(value: string | null | undefined): value is GalaxyPaletteId {
  return value === "nebula" || value === "mint" || value === "sunset";
}

export function readGalaxyPalette(): GalaxyPaletteId {
  try {
    const saved = localStorage.getItem(KEY);
    if (isGalaxyPaletteId(saved)) return saved;
  } catch {
    // Private mode or a blocked store: the built-in default still works.
  }
  return "nebula";
}

export function writeGalaxyPalette(id: GalaxyPaletteId): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // The choice still applies this session; only persistence is lost.
  }
}

export type DomainStyle = "spiral" | "binary" | "dust" | "wide" | "ring";
export interface GalaxyDomain {
  core: string; outer: string; tint: string; arms: number; twist: number;
  density: number; coreR: number; spin: number; spread: number; style: DomainStyle;
}
/** One distinct star-forming system per home port plus the in-orbit system. */
export const GALAXY_DOMAINS: readonly GalaxyDomain[] = [
  { core: "#ff8a4c", outer: "#9c3324", tint: "#3a100c", arms: 2, twist: 2.6, density: 0.9, coreR: 0.2, spin: 0.015, spread: 0.84, style: "spiral" },
  { core: "#ffe1a0", outer: "#b98c4c", tint: "#2a2010", arms: 2, twist: 3.6, density: 1.25, coreR: 0.24, spin: 0.008, spread: 1.0, style: "binary" },
  { core: "#cc4448", outer: "#5c1e2b", tint: "#220a12", arms: 1, twist: 1.2, density: 0.6, coreR: 0.13, spin: 0.004, spread: 0.92, style: "dust" },
  { core: "#c4e6ff", outer: "#3f86cf", tint: "#0c2038", arms: 4, twist: 1.4, density: 0.85, coreR: 0.32, spin: 0.02, spread: 1.06, style: "wide" },
  { core: "#5ce0b4", outer: "#1f8f8c", tint: "#082a28", arms: 3, twist: 0, density: 1.0, coreR: 0.28, spin: 0.007, spread: 1.0, style: "ring" },
];
export const domainOf = (which: "home" | "orbit", port: number): GalaxyDomain =>
  GALAXY_DOMAINS[which === "orbit" ? 4 : Math.max(0, Math.min(3, port))];

/** Keep every planet inside its own galaxy's hue family: categories still vary
 *  in brightness and saturation, but a blue galaxy never grows a red planet. */
export const domainHarmony = (color: string, domain: GalaxyDomain, variation: number): string =>
  harmonizeHue(color, variation >= 0 ? domain.core : domain.outer, 0.88, variation * 9);
