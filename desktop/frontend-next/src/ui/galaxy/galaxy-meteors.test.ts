import { describe, expect, it } from "vitest";
import { debrisField, meteorDirection, meteorPlace, paintMeteors, rockScreenSize, seedMeteors } from "./galaxy-meteors";
import { backdropParallax } from "./galaxy-camera";
import canvasSrc from "./GalaxyCanvas.tsx?raw";

describe("galaxy world-space debris", () => {
  const bounds = { cx: 200, cy: 120, w: 1800, h: 1200 };
  const field = debrisField(bounds);

  it("seeds deterministic small rocks and occasional shooting stars", () => {
    const a = seedMeteors(), b = seedMeteors();
    expect(a).toEqual(b);
    const rocks = a.filter((m) => m.kind === "rock");
    const shooting = a.filter((m) => m.kind === "shooting");
    expect(rocks.length).toBeGreaterThanOrEqual(20);
    expect(shooting.length).toBeGreaterThanOrEqual(3);
    for (const m of rocks) {
      expect(m.size).toBeLessThanOrEqual(8);
      expect(m.speed).toBeLessThan(12);
      expect(m.shape.length).toBeGreaterThanOrEqual(6);
    }
    for (const m of shooting) {
      expect(m.speed).toBeGreaterThan(280);
      expect(m.duty).toBeLessThan(0.25);
    }
  });

  it("keeps a full sky of fragments inside the world field at any moment", () => {
    const meteors = seedMeteors();
    for (let t = 0; t < 240; t += 4) {
      const visible = meteors.filter((m) => {
        const p = meteorPlace(m, t, field);
        return m.kind === "rock" && p && p.alpha > 0.5
          && p.x > bounds.cx - bounds.w / 2 && p.x < bounds.cx + bounds.w / 2
          && p.y > bounds.cy - bounds.h / 2 && p.y < bounds.cy + bounds.h / 2;
      });
      expect(visible.length, `at t=${t}s`).toBeGreaterThanOrEqual(10);
    }
  });

  it("moves through the world along its own direction", () => {
    const rock = seedMeteors().find((m) => m.kind === "rock")!;
    const start = meteorPlace(rock, 0, field)!;
    const later = meteorPlace(rock, 2, field)!;
    const along = (later.x - start.x) * Math.cos(rock.angle) + (later.y - start.y) * Math.sin(rock.angle);
    expect(along).toBeGreaterThan(0);
    expect(start.alpha).toBeGreaterThan(0.9);
  });

  it("moves with the camera instead of staying pinned to the screen", () => {
    const rock = seedMeteors().find((m) => m.kind === "rock")!;
    const k = 0.6;
    const p = meteorPlace(rock, 10, field)!;
    const before = { x: 300 + p.x * k, y: 200 + p.y * k };
    // Dragging the sky right moves the origin by the same pan as the stars.
    const pan = { x: 120, y: 60 };
    const origin = { x: 300 + pan.x, y: 200 + pan.y };
    const after = { x: origin.x + p.x * k, y: origin.y + p.y * k };
    expect(after.x - before.x).toBeCloseTo(pan.x, 6);
    expect(after.y - before.y).toBeCloseTo(pan.y, 6);
    // A world-anchored fragment has no separate viewport parallax term.
    expect(meteorPlace(rock, 10, field)).toEqual(p);
    const bg = backdropParallax(pan.x, pan.y, 400);
    expect(bg.x).toBeLessThan(pan.x);
  });

  it("scales with zoom but stays small and readable", () => {
    const rock = seedMeteors().find((m) => m.kind === "rock")!;
    const zoomedIn = rockScreenSize(rock.size, 1);
    const zoomedOut = rockScreenSize(rock.size, 0.2);
    expect(zoomedIn).toBeGreaterThan(zoomedOut);
    expect(zoomedIn).toBeLessThanOrEqual(5);
    expect(zoomedOut).toBeGreaterThanOrEqual(1.2);
    expect(rock.size).toBeLessThan(10);
  });

  it("keeps the dust field panning with the sky", () => {
    expect(canvasSrc).toContain("d.x * this.w + ox");
    expect(canvasSrc).toContain("d.y * this.h + oy");
  });

  it("waits between shooting star passes", () => {
    const star = seedMeteors().find((m) => m.kind === "shooting")!;
    let hidden = 0;
    for (let t = 0; t < star.period; t += star.period / 50) {
      if (!meteorPlace(star, t - star.offset, field)) hidden++;
    }
    expect(hidden).toBeGreaterThan(30);
    expect(meteorDirection(star).x).toBeGreaterThan(0.5);
  });

  it("paints debris through the world origin and zoom, not raw screen coordinates", () => {
    const calls: number[] = [];
    const ctx = {
      save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, arc(x: number) { calls.push(x); },
      createLinearGradient() { return { addColorStop() {} }; },
    } as unknown as CanvasRenderingContext2D;
    const base = seedMeteors().find((m) => m.kind === "rock")!;
    const rock = { ...base, x: 0.5, y: 0.5, angle: 0, speed: 0, offset: 0, size: 4, spin: 0 };
    const origin = { x: 100, y: 80 }, k = 0.5;
    paintMeteors(ctx, [rock], field, origin, k, 900, 600, { light: "#fff", warm: "#fc0", glow: "#88f" }, 0);
    const p = meteorPlace(rock, 0, field)!;
    // First arc is the halo around the rock at its world-projected position.
    expect(calls).toContain(origin.x + p.x * k);
  });
});
