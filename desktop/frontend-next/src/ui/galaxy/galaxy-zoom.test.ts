import { describe, expect, it } from "vitest";
import { ZOOM_MAX, ZOOM_MIN, anchorPan, clampZoom, focusTargetZoom, FOCUS_ZOOM } from "./galaxy-zoom";
import { RECALL_PULSE_DUR, burstRecallParticles, recallPush, recallRing, type RecallPulse } from "./galaxy-pulse";
import type { MotionParticle } from "./canvasMath";
import { backdropParallax } from "./galaxy-camera";

describe("mouse-anchored zoom", () => {
  it("bounds zoom between 155% and 2000%", () => {
    expect(ZOOM_MIN).toBe(1.55);
    expect(ZOOM_MAX).toBe(20);
    expect(clampZoom(0.2)).toBe(1.55);
    expect(clampZoom(50)).toBe(20);
    expect(clampZoom(Number.NaN)).toBe(1.55);
  });

  it("keeps a deeper zoom when focusing a star instead of snapping back to 340%", () => {
    expect(FOCUS_ZOOM).toBe(3.4);
    expect(focusTargetZoom(1.55)).toBe(3.4);
    expect(focusTargetZoom(3.4)).toBe(3.4);
    expect(focusTargetZoom(10)).toBe(10);
    expect(focusTargetZoom(20)).toBe(20);
  });

  it("keeps the world point under the pointer fixed while zooming", () => {
    const before = 0.4, after = 0.8, center = { cx: 600, cy: 400 };
    const anchor = { x: 150, y: 120 }, pan = { x: 40, y: -30 };
    const oBefore = { x: center.cx + pan.x, y: center.cy + pan.y };
    const world = { x: (anchor.x - oBefore.x) / before, y: (anchor.y - oBefore.y) / before };
    const next = anchorPan(pan, anchor, center, before, after);
    const oAfter = { x: center.cx + next.x, y: center.cy + next.y };
    expect(oAfter.x + world.x * after).toBeCloseTo(anchor.x, 6);
    expect(oAfter.y + world.y * after).toBeCloseTo(anchor.y, 6);
  });

  it("ignores invalid scale ratios", () => {
    const pan = { x: 12, y: 34 };
    expect(anchorPan(pan, { x: 10, y: 10 }, { cx: 0, cy: 0 }, 0, 1)).toEqual(pan);
  });
});

describe("backdrop parallax", () => {
  it("moves the starfield in the same direction as the drag, just slower", () => {
    expect(backdropParallax(-100, -80, 400)).toEqual({ x: -22, y: -17.6 });
    expect(backdropParallax(100, 80, 400)).toEqual({ x: 22, y: 17.6 });
    expect(backdropParallax(10000, -10000, 400)).toEqual({ x: 240, y: -240 });
  });
});

describe("stop-all recall pulse", () => {
  it("pushes nearby stars outward and leaves distant ones alone", () => {
    const center = { x: 0, y: 0 };
    const near = recallPush(center, { x: 100, y: 0 });
    expect(near.x).toBeGreaterThan(0);
    expect(near.y).toBe(0);
    const far = recallPush(center, { x: 2000, y: 0 });
    expect(far).toEqual({ x: 0, y: 0 });
  });

  it("expands three fading rings within the pulse duration", () => {
    expect(RECALL_PULSE_DUR).toBeGreaterThan(1);
    const mid = recallRing(0.5, 0, 1000);
    expect(mid.radius).toBeGreaterThan(0);
    expect(mid.alpha).toBeGreaterThan(0);
    expect(recallRing(0.01, 2, 1000).alpha).toBe(0);
    expect(recallRing(1, 0, 1000).alpha).toBe(0);
  });

  it("emits a radial particle burst from the centre", () => {
    const pulse: RecallPulse = { t: 0, x: 0, y: 0, color: "#c99b4e", good: "#7fd9a6" };
    const particles: MotionParticle[] = [];
    burstRecallParticles(pulse, particles, 480);
    expect(particles.length).toBeGreaterThan(40);
    expect(particles.every((p) => Math.hypot(p.vx, p.vy) > 0)).toBe(true);
  });
});
