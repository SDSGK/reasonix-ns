// The star map's three built-in palettes, carried over from project-console.
// A person picks one on the galaxy settings page; the choice is kept in the
// window so the next visit opens on the same sky.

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
