import { describe, expect, it } from "vitest";
import { meteorPlace, meteorDirection, seedMeteors } from "./galaxy-meteors";
import { backdropParallax } from "./galaxy-camera";
import canvasSrc from "./GalaxyCanvas.tsx?raw";

describe("galaxy background meteors", () => {
  const w = 1280, h = 800;

  it("seeds deterministic drifting rocks and occasional shooting stars", () => {
    const a = seedMeteors(), b = seedMeteors();
    expect(a).toEqual(b);
    const rocks = a.filter((m) => m.kind === "rock");
    const shooting = a.filter((m) => m.kind === "shooting");
    expect(rocks.length).toBeGreaterThanOrEqual(12);
    expect(shooting.length).toBeGreaterThanOrEqual(3);
    for (const m of rocks) {
      expect(m.size).toBeGreaterThan(2);
      expect(m.speed).toBeLessThan(30);
      expect(m.shape.length).toBeGreaterThanOrEqual(6);
    }
    for (const m of shooting) {
      expect(m.speed).toBeGreaterThan(180);
      expect(m.duty).toBeLessThan(0.25);
    }
  });

  it("keeps most rocks drifting on screen at any moment over a long window", () => {
    const meteors = seedMeteors();
    for (let t = 0; t < 180; t += 3) {
      const visible = meteors.filter((m) => {
        const p = meteorPlace(m, t, w, h);
        return m.kind === "rock" && p && p.alpha > 0.5 && p.x > 0 && p.x < w && p.y > 0 && p.y < h;
      });
      expect(visible.length, `at t=${t}s`).toBeGreaterThanOrEqual(10);
    }
  });

  it("drifts along its direction and fades only in the off-screen margin", () => {
    const meteors = seedMeteors();
    const rock = meteors.find((m) => {
      const p = meteorPlace(m, 0, w, h)!;
      return m.kind === "rock" && p.x > 200 && p.x < w - 200 && p.y > 200 && p.y < h - 200;
    })!;
    const start = meteorPlace(rock, 0, w, h)!;
    const later = meteorPlace(rock, 2, w, h)!;
    expect(start.alpha).toBeGreaterThan(0.9);
    const along = (later.x - start.x) * Math.cos(rock.angle) + (later.y - start.y) * Math.sin(rock.angle);
    expect(along).toBeGreaterThan(0);
    expect(Math.sign(later.x - start.x)).toBe(Math.sign(Math.cos(rock.angle)) || 0);
  });

  it("parallax moves with the drag direction, not against it", () => {
    const meteor = seedMeteors()[0];
    const a = meteorPlace(meteor, 10, w, h, 0, 0)!;
    const b = meteorPlace(meteor, 10, w, h, 120, 80)!;
    expect(b.x).toBeGreaterThan(a.x);
    expect(b.y).toBeGreaterThan(a.y);
    // Still slower than the camera, so it reads as a deeper layer.
    expect(b.x - a.x).toBeLessThan(120);
    const bg = backdropParallax(120, 80, 400);
    expect(bg.x).toBeGreaterThan(0);
    expect(bg.y).toBeGreaterThan(0);
  });

  it("keeps the dust field moving the same way as panning", () => {
    expect(canvasSrc).toContain("d.x * this.w + ox");
    expect(canvasSrc).toContain("d.y * this.h + oy");
    expect(canvasSrc).not.toContain("d.x * this.w - ox");
  });

  it("waits between shooting star passes and starts off-screen", () => {
    const stars = seedMeteors().filter((m) => m.kind === "shooting");
    const star = stars[0];
    let hidden = 0;
    for (let t = 0; t < star.period; t += star.period / 50) {
      if (!meteorPlace(star, t - star.offset, w, h)) hidden++;
    }
    expect(hidden).toBeGreaterThan(30);
    expect(meteorDirection(star).x).toBeGreaterThan(0.5);
    const first = meteorPlace(star, -star.offset, w, h);
    expect(first === null || first.alpha < 0.05).toBe(true);
  });
});
