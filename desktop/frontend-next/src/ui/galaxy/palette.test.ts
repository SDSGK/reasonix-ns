// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isGalaxyPaletteId, readGalaxyPalette, writeGalaxyPalette } from "./palette";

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
