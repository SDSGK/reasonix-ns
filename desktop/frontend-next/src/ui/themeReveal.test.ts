// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  REVEAL_MARK, REVEAL_MS, REVEAL_PSEUDO,
  canReveal, currentOrigin, forgetPointer, notePointer,
  revealFrames, revealGeometry, revealScheme,
} from "./themeReveal";

describe("revealGeometry", () => {
  it("reaches the farthest corner from the click", () => {
    // Click at the top-left: the farthest point is the bottom-right corner.
    expect(revealGeometry(0, 0, 800, 600)).toEqual({ x: 0, y: 0, radius: 1000 });
    // Click dead centre: all four corners are equidistant.
    const c = revealGeometry(400, 300, 800, 600);
    expect(c.x).toBe(400);
    expect(c.y).toBe(300);
    expect(c.radius).toBeCloseTo(500);
  });

  it("still covers the viewport when the click is off-centre", () => {
    const g = revealGeometry(750, 100, 1000, 1000);
    expect(g.radius).toBeGreaterThanOrEqual(Math.hypot(1000 - 750, 1000 - 100));
  });
});

describe("revealFrames", () => {
  it("opens a circle from zero to the covering radius at the click", () => {
    const frames = revealFrames({ x: 120, y: 80, radius: 900 });
    expect(frames.clipPath).toEqual([
      "circle(0px at 120px 80px)",
      "circle(900px at 120px 80px)",
    ]);
  });
});

describe("canReveal", () => {
  it("needs both View Transitions and full effects", () => {
    expect(canReveal({ startViewTransition: () => ({ ready: Promise.resolve(), finished: Promise.resolve() }), reduced: false })).toBe(true);
    expect(canReveal({ startViewTransition: () => ({ ready: Promise.resolve(), finished: Promise.resolve() }), reduced: true })).toBe(false);
    expect(canReveal({ reduced: false })).toBe(false);
  });
});

describe("origin timing", () => {
  beforeEach(() => forgetPointer());

  it("uses the viewport centre when nothing was clicked recently", () => {
    expect(currentOrigin(800, 600)).toEqual({ x: 400, y: 300 });
  });

  it("uses a fresh click as the centre", () => {
    notePointer(50, 70);
    expect(currentOrigin(800, 600)).toEqual({ x: 50, y: 70 });
  });

  it("forgets a stale click", () => {
    notePointer(50, 70);
    // Pretend 2 seconds passed (past the 1500ms fresh window).
    expect(currentOrigin(800, 600, Date.now() + 2000)).toEqual({ x: 400, y: 300 });
  });
});

describe("revealScheme", () => {
  beforeEach(() => {
    forgetPointer();
    delete document.documentElement.dataset[REVEAL_MARK];
  });

  it("applies directly when the engine cannot reveal", () => {
    const apply = vi.fn();
    const ran = revealScheme(apply, { reduced: true }, () => revealGeometry(0, 0, 100, 100));
    expect(ran).toBe(false);
    expect(apply).toHaveBeenCalledOnce();
  });

  it("wraps the DOM change in a View Transition and animates the new root", async () => {
    let captured: (() => void) | undefined;
    const animate = vi.fn(() => ({ finished: Promise.resolve() }));
    const doc = {
      reduced: false,
      startViewTransition: (fn: () => void) => {
        captured = fn;
        return { ready: Promise.resolve(), finished: Promise.resolve() };
      },
    };
    const apply = vi.fn();
    const ran = revealScheme(apply, doc, () => revealGeometry(10, 20, 800, 600), animate);
    expect(ran).toBe(true);
    expect(captured).toBeTypeOf("function");
    captured!();
    expect(apply).toHaveBeenCalledOnce();
    await Promise.resolve();
    await Promise.resolve();
    expect(animate).toHaveBeenCalledOnce();
    const [frames, options] = animate.mock.calls[0] as unknown as [{ clipPath: [string, string] }, Record<string, unknown>];
    expect(frames.clipPath[0]).toBe("circle(0px at 10px 20px)");
    expect(options.pseudoElement).toBe(REVEAL_PSEUDO);
    expect(options.duration).toBe(REVEAL_MS);
    await Promise.resolve();
    expect(document.documentElement.dataset[REVEAL_MARK]).toBeUndefined();
  });
});
