import { describe, expect, it } from "vitest";
import { ORB_SCALE, SWAY_MAX_ANGLE, TRACK_LIFE, TRACK_MAX_POINTS, appendTrack, harmonizeHue, homeSway, hslOf, mix, rgba, rgb, starOrbRadius, stepParticles, trackAlpha, type MotionParticle, type TrackPoint } from "./canvasMath";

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

  it("keeps the visible sphere ~3.5x the original diameter after the 1.5x step-down", () => {
    // Old: radius 3..9.2 with orb scale 1.18; current: 11.2..34.35 with ORB_SCALE.
    // The wider rings shrink the fit scale k to ~0.86 of the old value.
    const k = 0.4, kRatio = 0.86;
    expect(ORB_SCALE).toBeGreaterThan(1.18);
    for (const [oldR, newR] of [[3, 11.2], [9.2, 34.35], [1.8, 6.72], [4.2, 15.68]]) {
      const oldDiameter = 2 * oldR * 1.18 * k;
      const newDiameter = 2 * starOrbRadius(newR, k * kRatio);
      expect(newDiameter / oldDiameter, `radius ${oldR} -> ${newR}`).toBeGreaterThanOrEqual(3.4);
    }
  });
});

describe("galaxy colour harmony and slow sway", () => {
  const hueDelta = (a: string, b: string) => {
    const d = Math.abs(hslOf(a)[0] - hslOf(b)[0]) % 360;
    return Math.min(d, 360 - d);
  };

  it("pulls category colours into the host galaxy hue family", () => {
    const targets = ["#ff8a4c", "#ffe1a0", "#cc4448", "#c4e6ff", "#5ce0b4"];
    const sources = ["#c99b4e", "#d9a24a", "#4d9fec", "#8778c4", "#f07c70"];
    for (const target of targets) {
      for (const source of sources) {
        for (const jitter of [-9, -4.5, 0, 4.5, 9]) {
          const out = harmonizeHue(source, target, 0.88, jitter);
          expect(out.startsWith("rgb(")).toBe(true);
          expect(rgba(out, 0.5)).not.toContain("NaN");
          expect(hueDelta(out, target), `${source} in ${target} jitter ${jitter}`).toBeLessThan(45);
        }
      }
    }
  });

  it("sways each home port deterministically within the 30 degree cap", () => {
    expect(homeSway(0, 12, true)).toBe(0);
    for (let port = 0; port < 4; port++) {
      let peak = 0;
      for (let t = 0; t <= 240; t += 0.5) {
        const a = homeSway(port, t);
        expect(a).toBe(homeSway(port, t));
        expect(Math.abs(a)).toBeLessThanOrEqual(SWAY_MAX_ANGLE);
        expect(Math.abs(a)).toBeLessThan(0.06);
        peak = Math.max(peak, Math.abs(a));
      }
      expect(peak).toBeGreaterThan(0.02);
    }
  });
});

describe("60-second movement track and particle lifecycle", () => {
  it("fades a track over 60 seconds and caps it at 120 points", () => {
    expect(trackAlpha(-1, 1)).toBe(0);
    expect(trackAlpha(0, 1)).toBe(1);
    expect(trackAlpha(TRACK_LIFE, 1)).toBe(0);
    expect(trackAlpha(30, 1)).toBeLessThan(trackAlpha(5, 1));
    const track: TrackPoint[] = [];
    let total = 0;
    for (let i = 0; i < 200; i++) total = appendTrack(track, i, i * 2, i * 0.5, 1, total);
    expect(track.length).toBeLessThanOrEqual(TRACK_MAX_POINTS);
    expect(60 - track[0].t).toBeLessThanOrEqual(TRACK_LIFE);
    expect(total).toBe(track.length);
  });

  it("ages and retires particles", () => {
    const parts: MotionParticle[] = [{ x: 0, y: 0, vx: 10, vy: 0, age: 0, life: 0.5, size: 2, color: "#ffffff", spark: false }];
    expect(stepParticles(parts, 0.1, () => true)).toBe(true);
    expect(parts[0].x).toBeGreaterThan(0);
    expect(stepParticles(parts, 0.5, () => true)).toBe(false);
    expect(parts.length).toBe(0);
  });
});
