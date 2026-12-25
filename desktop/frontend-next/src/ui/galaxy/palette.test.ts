// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hslOf } from "./canvasMath";
import { GALAXY_DOMAINS, domainHarmony, domainOf, isGalaxyPaletteId, readGalaxyPalette, writeGalaxyPalette } from "./palette";

describe("galaxy palette choice", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("defaults to nebula and persists a picked palette", () => {
    expect(readGalaxyPalette()).toBe("nebula");
    writeGalaxyPalette("mint");
    expect(readGalaxyPalette()).toBe("mint");
    writeGalaxyPalette("sunset");
    expect(readGalaxyPalette()).toBe("sunset");
  });

  it("falls back on an unknown saved id", () => {
    localStorage.setItem("galaxy.palette", "unknown");
    expect(readGalaxyPalette()).toBe("nebula");
  });

  it("recognises only the three built-in ids", () => {
    expect(isGalaxyPaletteId("nebula")).toBe(true);
    expect(isGalaxyPaletteId("mint")).toBe(true);
    expect(isGalaxyPaletteId("sunset")).toBe(true);
    expect(isGalaxyPaletteId("other")).toBe(false);
  });
});

describe("galaxy domain colour families", () => {
  const hueDelta = (a: string, b: string) => {
    const d = Math.abs(hslOf(a)[0] - hslOf(b)[0]) % 360;
    return Math.min(d, 360 - d);
  };

  it("keeps 40+ planets within their own galaxy hue, never a red orb in a blue galaxy", () => {
    const sources = ["#c99b4e", "#d95926", "#4d9fec", "#8778c4", "#f07c70"];
    for (let which = 0; which < 5; which++) {
      const isOrbit = which === 4;
      const D = domainOf(isOrbit ? "orbit" : "home", isOrbit ? 0 : which);
      for (let i = 0; i < 48; i++) {
        const variation = ((i * 7) % 9 - 4) * 0.25;
        const color = domainHarmony(sources[i % sources.length], D, variation);
        expect(hueDelta(color, D.core), `domain ${which} planet ${i}`).toBeLessThan(45);
      }
    }
  });

  it("has five distinct domain systems", () => {
    expect(GALAXY_DOMAINS).toHaveLength(5);
    expect(new Set(GALAXY_DOMAINS.map((d) => d.style)).size).toBe(5);
    expect(new Set(GALAXY_DOMAINS.map((d) => d.core)).size).toBe(5);
  });
});
