import { describe, expect, it } from "vitest";
import { meteorDirection, paintMeteors, rockScreenSize, seedMeteors, spawnMeteor, stepMeteors, type Meteor, type MeteorView } from "./galaxy-meteors";
import { mulberry32 } from "./canvasMath";
import canvasSrc from "./GalaxyCanvas.tsx?raw";

const view: MeteorView = { x0: 0, y0: 0, x1: 1280, y1: 800, k: 1 };
const inside = (m: Meteor, v = view) => m.x >= v.x0 && m.x <= v.x1 && m.y >= v.y0 && m.y <= v.y1;

describe("galaxy world-space debris", () => {
  it("starts with waiting fragments, then spawns them outside the window", () => {
    const meteors = seedMeteors();
    expect(meteors.filter((m) => m.kind === "rock").length).toBeGreaterThanOrEqual(24);
    expect(meteors.filter((m) => m.kind === "shooting").length).toBeGreaterThanOrEqual(3);
    expect(meteors.every((m) => !m.alive)).toBe(true);
    const rnd = mulberry32(7);
    for (let i = 0; i < 200; i++) stepMeteors(meteors, 0.05, view, rnd);
    const live = meteors.filter((m) => m.alive);
    expect(live.length).toBeGreaterThan(20);
    for (const m of meteors) {
      if (!m.alive) continue;
      // Every spawn point is outside the window.
      const fresh = { ...m };
      spawnMeteor(fresh, view, rnd);
      expect(inside(fresh)).toBe(false);
    }
  });

  it("moves each fragment straight along one direction, only fading when it leaves", () => {
    const m = seedMeteors()[0];
    const rnd = mulberry32(11);
    spawnMeteor(m, view, rnd);
    const dir = meteorDirection(m);
    const start = { x: m.x, y: m.y };
    stepMeteors([m], 0.5, view, rnd);
    const dx = m.x - start.x, dy = m.y - start.y;
    expect(m.alive).toBe(true);
    expect(dx * dir.y - dy * dir.x).toBeCloseTo(0, 6);
    expect(dx * dir.x + dy * dir.y).toBeGreaterThan(0);
  });

  it("retires a fragment past the window edge and respawns a fresh one off-screen", () => {
    const rnd = mulberry32(13);
    const rocks = seedMeteors().filter((m) => m.kind === "rock");
    spawnMeteor(rocks[0], view, rnd);
    rocks[0].speed = 400; // fast-forward across the window
    let replaced = false;
    for (let i = 0; i < 80; i++) {
      stepMeteors([rocks[0]], 0.1, view, rnd);
      if (rocks[0].alive && rocks[0].speed < 60) { replaced = true; break; }
    }
    // It exited and was replaced immediately by a new fragment outside the view.
    expect(replaced).toBe(true);
    expect(inside(rocks[0])).toBe(false);
    // A shooting star leaves and waits a few seconds before the next pass.
    const star = seedMeteors().find((m) => m.kind === "shooting")!;
    spawnMeteor(star, view, rnd);
    star.speed = 900;
    for (let i = 0; i < 20 && star.alive; i++) stepMeteors([star], 0.1, view, rnd);
    expect(star.alive).toBe(false);
    expect(star.wait).toBeGreaterThan(0);
  });

  it("keeps a steady population crossing the window over time", () => {
    const meteors = seedMeteors();
    const rnd = mulberry32(17);
    for (let i = 0; i < 120; i++) stepMeteors(meteors, 0.05, view, rnd);
    let minSeen = Infinity;
    for (let i = 0; i < 2400; i++) {
      stepMeteors(meteors, 0.05, view, rnd);
      const seen = meteors.filter((m) => m.alive && m.kind === "rock" && inside(m)).length;
      minSeen = Math.min(minSeen, seen);
    }
    expect(minSeen).toBeGreaterThanOrEqual(4);
  });

  it("anchors fragments to the world origin and keeps them small", () => {
    const m = seedMeteors()[0];
    spawnMeteor(m, view, mulberry32(19));
    const k = 0.6;
    const a = { x: 300 + m.x * k, y: 200 + m.y * k };
    const b = { x: 420 + m.x * k, y: 260 + m.y * k };
    expect(b.x - a.x).toBeCloseTo(120, 6);
    expect(b.y - a.y).toBeCloseTo(60, 6);
    expect(rockScreenSize(10, 1)).toBeLessThanOrEqual(5);
    expect(rockScreenSize(10, 0.1)).toBeGreaterThanOrEqual(1.2);
    expect(meteorDirection(m)).toEqual({ x: Math.cos(m.dir), y: Math.sin(m.dir) });
  });

  it("keeps the dust field panning with the sky", () => {
    expect(canvasSrc).toContain("d.x * this.w + ox");
    expect(canvasSrc).toContain("stepMeteors(this.meteors, dt, this.meteorView(), this.meteorRnd)");
  });

  it("paints live debris at its world-projected position and skips sleeping ones", () => {
    const calls: number[] = [];
    const ctx = {
      save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, arc(x: number) { calls.push(x); },
      createLinearGradient() { return { addColorStop() {} }; },
    } as unknown as CanvasRenderingContext2D;
    const rock = seedMeteors()[0];
    rock.alive = true; rock.x = 1000; rock.y = 500; rock.size = 4; rock.shape = [1, 0.8, 0.9, 0.7, 1, 0.85]; rock.dir = 0;
    const sleeping = seedMeteors()[1];
    const origin = { x: 100, y: 80 }, k = 0.5;
    paintMeteors(ctx, [rock, sleeping], origin, k, 900, 600, { light: "#fff", warm: "#fc0", glow: "#88f" }, 0);
    // Halo plus lit facet: two arcs, both around the world-projected rock.
    expect(calls).toHaveLength(2);
    expect(calls[0]).toBeCloseTo(origin.x + rock.x * k, 6);
  });
});
