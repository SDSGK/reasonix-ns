import { describe, expect, it } from "vitest";
import { allocateHomeSlots, allocateOrbitSlots, planStarLabels } from "./galaxy-slots";

const homeLayout = { arms: 2, twist: 2.6, squash: 0.78, homeR: 320 };
const homeStar = (id: string, arm: number, u: number) => ({
  id, arm, u, jitterA: 0, jitterR: 0,
  homeAngle: 0, homeU: 0, homeAngleGoal: 0, homeUGoal: 0, homeSlotAssigned: false,
});
const orbitStar = (id: string, seq: number) => ({
  id, seq, ring: 0, phase: 0, ringGoal: 0, phaseGoal: 0, slotAssigned: false,
});

describe("galaxy slot allocation", () => {
  it("keeps same-arm home stars apart when several groups share an arm", () => {
    // Four projects, two groups on arm 0 and two on arm 1 — the old formula
    // gave identical (arm, u) to the single-star groups and stacked them.
    const stars = [
      homeStar("a", 0, 0.6), homeStar("b", 0, 0.6),
      homeStar("c", 1, 0.6), homeStar("d", 1, 0.6),
    ];
    allocateHomeSlots(stars, homeLayout);
    const minSep = 160 / homeLayout.homeR;
    for (let i = 0; i < stars.length; i++) {
      for (let j = i + 1; j < stars.length; j++) {
        const a = stars[i], b = stars[j];
        const d = Math.hypot(
          Math.cos(a.homeAngle) * a.homeU - Math.cos(b.homeAngle) * b.homeU,
          (Math.sin(a.homeAngle) * a.homeU - Math.sin(b.homeAngle) * b.homeU) * homeLayout.squash,
        );
        expect(d, `${a.id} vs ${b.id}`).toBeGreaterThanOrEqual(minSep - 1e-6);
      }
    }
  });

  it("keeps settled home stars fixed when a new star arrives", () => {
    const a = homeStar("a", 0, 0.6), b = homeStar("b", 0, 0.6), c = homeStar("c", 1, 0.6);
    allocateHomeSlots([a, b, c], homeLayout);
    const before = { a: [a.homeAngleGoal, a.homeUGoal], b: [b.homeAngleGoal, b.homeUGoal], c: [c.homeAngleGoal, c.homeUGoal] };
    const d = homeStar("d", 1, 0.6);
    allocateHomeSlots([a, b, c, d], homeLayout);
    expect([a.homeAngleGoal, a.homeUGoal]).toEqual(before.a);
    expect([b.homeAngleGoal, b.homeUGoal]).toEqual(before.b);
    expect([c.homeAngleGoal, c.homeUGoal]).toEqual(before.c);
    const cd = Math.hypot(
      Math.cos(c.homeAngleGoal) * c.homeUGoal - Math.cos(d.homeAngleGoal) * d.homeUGoal,
      (Math.sin(c.homeAngleGoal) * c.homeUGoal - Math.sin(d.homeAngleGoal) * d.homeUGoal) * homeLayout.squash,
    );
    expect(cd).toBeGreaterThanOrEqual(160 / homeLayout.homeR - 1e-6);
  });

  it("spaces a partially filled orbit ring evenly around the circle", () => {
    const stars = [0, 1, 2, 3].map((seq) => orbitStar(String(seq), seq));
    allocateOrbitSlots(stars);
    expect(stars.map((s) => s.ring)).toEqual([0, 0, 0, 0]);
    expect(stars.map((s) => Number(s.phase.toFixed(4))).sort((a, b) => a - b)).toEqual([0, 1.5708, 3.1416, 4.7124]);
  });

  it("moves overflow onto outer rings with a per-ring cap", () => {
    const stars = Array.from({ length: 9 }, (_, seq) => orbitStar(String(seq), seq));
    allocateOrbitSlots(stars);
    expect(stars.filter((s) => s.ring === 0).length).toBe(4);
    expect(stars.filter((s) => s.ring === 1).length).toBe(5);
    const firstOuter = stars.find((s) => s.ring === 1)!;
    expect(firstOuter.phase).toBeCloseTo(0.7, 4);
  });

  it("never reshuffles existing orbit slots when a star launches or recalls", () => {
    const stars = [0, 1, 2, 3].map((seq) => orbitStar(String(seq), seq));
    allocateOrbitSlots(stars);
    const before = stars.map((s) => [s.ringGoal, s.phaseGoal]);
    const newcomer = orbitStar("new", 4);
    // The reservation happens before launch() computes the flight trajectory.
    allocateOrbitSlots([...stars, newcomer]);
    expect(stars.map((s) => [s.ringGoal, s.phaseGoal])).toEqual(before);
    expect(newcomer.ringGoal).toBe(1);
    expect(newcomer.ring).toBe(1);
    expect(newcomer.phase).toBe(newcomer.phaseGoal);
    // Releasing a star also leaves the remaining slots alone.
    allocateOrbitSlots(stars.slice(1));
    expect(stars.slice(1).map((s) => [s.ringGoal, s.phaseGoal])).toEqual(before.slice(1));
  });
});

it("keeps centred labels from overlapping when two stars sit close", () => {
  const stars = [
    { id: "a", name: "项目管理（辅）", unrecognized: false, score: 5, radius: 6, pos: { x: 100, y: 100 } },
    { id: "b", name: "临床验证", unrecognized: false, score: 4, radius: 6, pos: { x: 115, y: 96 } },
  ];
  const labels = planStarLabels(stars, { x: 0, y: 0 }, 1.5, { w: 900, h: 600, selected: null });
  const a = labels.get("a")!, b = labels.get("b")!;
  const fs = 14, wa = "项目管理（辅）".length * fs * 0.95, wb = "临床验证".length * fs * 0.95;
  const overlap = a.x - wa / 2 < b.x + wb / 2 && a.x + wa / 2 > b.x - wb / 2 && a.y - fs < b.y + 3 && a.y + 3 > b.y - fs;
  expect(overlap).toBe(false);
});
