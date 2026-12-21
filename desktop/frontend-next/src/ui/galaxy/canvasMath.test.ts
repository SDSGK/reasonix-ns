import { describe, expect, it } from "vitest";
import { mix, rgba, rgb } from "./canvasMath";

describe("canvas colour helpers", () => {
  it("parses hex and rgb() alike", () => {
    expect(rgb("#5aa0e8")).toEqual([90, 160, 232]);
    expect(rgb("rgb(90, 160, 232)")).toEqual([90, 160, 232]);
  });

  it("rgba accepts the output of mix (rgb string) — the galaxy nebula bug", () => {
    const blended = mix("#513a8c", "#ffffff", 0.35);
    expect(blended.startsWith("rgb(")).toBe(true);
    // This used to produce NaN/black because rgb() treated the rgb() string as hex.
    expect(rgba(blended, 0.5)).toMatch(/^rgba\(\d+,\d+,\d+,0\.5\)$/);
    expect(rgba(blended, 0.5)).not.toContain("NaN");
  });
});
