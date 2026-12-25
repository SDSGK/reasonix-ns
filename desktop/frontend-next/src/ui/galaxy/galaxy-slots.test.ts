import { describe, expect, it } from "vitest";
import { ORB_SCALE, SATELLITE_GAP, SATELLITE_RADIUS_RATIO, satelliteOrbit, satelliteRadius, starOrbRadius } from "./canvasMath";
import { HOME_DIRS, HOME_DISC_MARGIN, HOME_MIN_SEP, HOME_NAMES, allocateHomeSlots, allocateOrbitSlots, hitStar, homeCompassDistance, homePortOf, planStarLabels, resolveSatellites } from "./galaxy-slots";

const homeLayout = { arms: 2, twist: 2.6, squash: 0.78, homeR: 320 };
const homeStar = (id: string, arm: number, u: number, radius = 16.8) => ({
  id, arm, u, jitterA: 0, jitterR: 0, radius,
  homeAngle: 0, homeU: 0, homeAngleGoal: 0, homeUGoal: 0, homeSlotAssigned: false,
});
const orbitStar = (id: string, seq: number) => ({
  id, seq, ring: 0, phase: 0, ringGoal: 0, phaseGoal: 0, slotAssigned: false,
});

describe("galaxy slot allocation", () => {
  it("assigns projects stably across the near-Earth home ports", () => {
    expect(HOME_NAMES).toEqual(["比邻星", "南门二", "巴纳德星", "天狼星"]);
    const ids = Array.from({ length: 120 }, (_, i) => `project-${i}`);
    const counts = new Array(HOME_NAMES.length).fill(0);
    for (const id of ids) {
      const port = homePortOf(id);
      expect(port).toBeGreaterThanOrEqual(0);
      expect(port).toBeLessThan(HOME_NAMES.length);
      expect(homePortOf(id)).toBe(port);
      counts[port]++;
    }
    for (const n of counts) expect(n).toBeGreaterThan(10);
  });

  it("places the four home ports up, right, down and left with >=420 clearance", () => {
    expect(HOME_DIRS).toEqual([
      { x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 },
    ]);
    for (const homeR of [240, 320, 412, 520]) {
      for (const orbitR of [110, 188, 668, 1052]) {
        const dist = homeCompassDistance(homeR, orbitR);
        const homes = HOME_DIRS.map((d) => ({ x: d.x * dist, y: d.y * dist }));
        // Conservative disc radii: max rotated ellipse extent + planet/moon reach.
        const hr = homeR * 1.02 + HOME_DISC_MARGIN, orr = orbitR * 1.06 + HOME_DISC_MARGIN;
        expect(dist - hr - orr, `home↔orbit homeR=${homeR} orbitR=${orbitR}`).toBeGreaterThanOrEqual(420 - 1e-6);
        for (let i = 0; i < homes.length; i++) {
          for (let j = i + 1; j < homes.length; j++) {
            const gap = Math.hypot(homes[i].x - homes[j].x, homes[i].y - homes[j].y) - 2 * hr;
            expect(gap, `homes ${i}↔${j} homeR=${homeR} orbitR=${orbitR}`).toBeGreaterThanOrEqual(420 - 1e-6);
          }
        }
      }
    }
  });

  it("keeps same-arm home stars apart when several groups share an arm", () => {
    // Four projects, two groups on arm 0 and two on arm 1 — the old formula
    // gave identical (arm, u) to the single-star groups and stacked them.
    const stars = [
      homeStar("a", 0, 0.6), homeStar("b", 0, 0.6),
      homeStar("c", 1, 0.6), homeStar("d", 1, 0.6),
    ];
    allocateHomeSlots(stars, homeLayout);
    const minSep = HOME_MIN_SEP / homeLayout.homeR;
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
    expect(cd).toBeGreaterThanOrEqual(HOME_MIN_SEP / homeLayout.homeR - 1e-6);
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
    { id: "a", name: "项目管理（辅）", unrecognized: false, score: 5, radius: 16.5, pos: { x: 100, y: 100 } },
    { id: "b", name: "临床验证", unrecognized: false, score: 4, radius: 16.5, pos: { x: 115, y: 96 } },
  ];
  const labels = planStarLabels(stars, { x: 0, y: 0 }, 1.5, { w: 900, h: 600, selected: null });
  const a = labels.get("a")!, b = labels.get("b")!;
  const fs = 14, wa = "项目管理（辅）".length * fs * 0.95, wb = "临床验证".length * fs * 0.95;
  const overlap = a.x - wa / 2 < b.x + wb / 2 && a.x + wa / 2 > b.x - wb / 2 && a.y - fs < b.y + 3 && a.y + 3 > b.y - fs;
  expect(overlap).toBe(false);
});

it("keeps enlarged home planets from covering each other even at max radius", () => {
  const stars = Array.from({ length: 8 }, (_, i) => homeStar(`s${i}`, i % 2, 0.6, 51.52));
  allocateHomeSlots(stars, homeLayout);
  const minWorld = 2 * 51.52 * ORB_SCALE;
  for (let i = 0; i < stars.length; i++) {
    for (let j = i + 1; j < stars.length; j++) {
      const a = stars[i], b = stars[j];
      const d = Math.hypot(
        Math.cos(a.homeAngle) * a.homeU - Math.cos(b.homeAngle) * b.homeU,
        (Math.sin(a.homeAngle) * a.homeU - Math.sin(b.homeAngle) * b.homeU) * homeLayout.squash,
      ) * homeLayout.homeR;
      expect(d, `${a.id} vs ${b.id}`).toBeGreaterThanOrEqual(minWorld - 1e-6);
    }
  }
});

it("fits a dense home galaxy of max-size planets without sphere overlap", () => {
  // 10 stars at uses≈36 (radius 51.52) give total uses≈360 → homeR≈412.
  const layout = { ...homeLayout, homeR: 412 };
  const stars = Array.from({ length: 10 }, (_, i) => homeStar(`s${i}`, i % 2, 0.6, 51.52));
  allocateHomeSlots(stars, layout);
  const minWorld = 2 * 51.52 * ORB_SCALE;
  for (let i = 0; i < stars.length; i++) {
    for (let j = i + 1; j < stars.length; j++) {
      const a = stars[i], b = stars[j];
      const d = Math.hypot(
        Math.cos(a.homeAngle) * a.homeU - Math.cos(b.homeAngle) * b.homeU,
        (Math.sin(a.homeAngle) * a.homeU - Math.sin(b.homeAngle) * b.homeU) * layout.squash,
      ) * layout.homeR;
      expect(d, `${a.id} vs ${b.id}`).toBeGreaterThanOrEqual(minWorld - 1e-6);
    }
  }
});

it("keeps labels clear of enlarged planet bodies", () => {
  const stars = [
    { id: "a", name: "项目管理（辅）", unrecognized: false, score: 5, radius: 51.52, pos: { x: 100, y: 100 } },
    { id: "b", name: "临床验证", unrecognized: false, score: 4, radius: 51.52, pos: { x: 140, y: 100 } },
  ];
  const k = 0.6;
  const labels = planStarLabels(stars, { x: 0, y: 0 }, k, { w: 900, h: 600, selected: null });
  const fs = clampLabelFont(k);
  for (const s of stars) {
    const place = labels.get(s.id)!;
    const body = starOrbRadius(s.radius, k);
    const x = s.pos.x * k, y = s.pos.y * k;
    const w = s.name.length * fs * 0.95;
    const rect = { x0: place.x - w / 2, x1: place.x + w / 2, y0: place.y - fs, y1: place.y + 3 };
    const overlap = rect.x0 < x + body && rect.x1 > x - body && rect.y0 < y + body && rect.y1 > y - body;
    expect(overlap, `${s.id} label over planet body`).toBe(false);
  }
});

const clampLabelFont = (k: number) => Math.max(10, Math.min(14, 11 * k));

describe("planet and satellite relationships", () => {
  it("uses explicit parentId first, then dependsOn, ignoring self and unknown ids", () => {
    const projects = [
      { id: "main", dependsOn: ["lib"] },
      { id: "aux", parentId: "main" },
      { id: "lib", dependsOn: ["main"] },
      { id: "self", dependsOn: ["self"] },
      { id: "ghost", dependsOn: ["nope"] },
    ];
    expect([...resolveSatellites(projects)]).toEqual([["aux", "main"], ["lib", "main"]]);
  });

  it("cuts longer dependency cycles so parent chains stay finite", () => {
    const parents = resolveSatellites([
      { id: "a", dependsOn: ["b"] },
      { id: "b", dependsOn: ["c"] },
      { id: "c", dependsOn: ["a"] },
    ]);
    expect(parents.size).toBe(2);
    for (const id of parents.keys()) {
      const seen = new Set<string>();
      let cur: string | undefined = id;
      while (cur) {
        expect(seen.has(cur), `cycle at ${cur}`).toBe(false);
        seen.add(cur);
        cur = parents.get(cur);
      }
    }
  });

  it("sizes moons at 0.45x their host and orbits them on a close circular path", () => {
    const host = { x: 100, y: 40, radius: 24 };
    const satR = satelliteRadius(host.radius);
    expect(satR / host.radius).toBeCloseTo(SATELLITE_RADIUS_RATIO, 6);
    const orbitR = (host.radius + satR) * ORB_SCALE + SATELLITE_GAP;
    const moon = { index: 0, count: 1, seed: 0.25 };
    const p0 = satelliteOrbit(host, moon, 0);
    const p1 = satelliteOrbit(host, moon, 1);
    const p2 = satelliteOrbit({ ...host, x: 200 }, moon, 0);
    expect(Math.hypot(p0.x - host.x, p0.y - host.y)).toBeCloseTo(orbitR, 6);
    expect(Math.hypot(p1.x - host.x, p1.y - host.y)).toBeCloseTo(orbitR, 6);
    expect(p1.x - p0.x !== 0 || p1.y - p0.y !== 0).toBe(true);
    expect(Math.hypot(p2.x - p0.x - 100, p2.y - p0.y)).toBeLessThan(1e-6);
    // Orbit stays clear of both spheres so a moon is never buried in its host.
    expect(orbitR).toBeGreaterThan(host.radius * ORB_SCALE + satR * ORB_SCALE);
    const siblings = [0, 1, 2].map((index) => satelliteOrbit(host, { index, count: 3, seed: 0.25 }, 0));
    for (let i = 0; i < siblings.length; i++) {
      for (let j = i + 1; j < siblings.length; j++) {
        expect(Math.hypot(siblings[i].x - siblings[j].x, siblings[i].y - siblings[j].y)).toBeGreaterThan(orbitR);
      }
    }
  });

  it("hits satellites at their drawn positions without stealing host clicks", () => {
    const host = { id: "main", pos: { x: 100, y: 100 }, radius: 24 };
    const moonPos = satelliteOrbit({ ...host.pos, radius: host.radius }, { index: 0, count: 1, seed: 0.25 }, 0);
    const moon = { id: "aux", pos: moonPos, radius: satelliteRadius(host.radius) };
    const k = 1;
    const screen = (v: { x: number; y: number }) => ({ x: v.x * k, y: v.y * k });
    expect(hitStar([host, moon], screen, k, moonPos.x * k, moonPos.y * k)?.id).toBe("aux");
    expect(hitStar([host, moon], screen, k, host.pos.x * k, host.pos.y * k)?.id).toBe("main");
  });

  it("keeps the host label fixed outside the moon orbit and hides unnamed moons until selected", () => {
    const host = { id: "main", name: "主项目", unrecognized: false, score: 9, radius: 24, pos: { x: 100, y: 100 }, hostPos: null };
    const base = { id: "aux", name: "辅项目", unrecognized: false, score: 1, radius: satelliteRadius(host.radius), hostPos: host.pos };
    const k = 1;
    const first = planStarLabels(
      [host, { ...base, pos: satelliteOrbit({ ...host.pos, radius: host.radius }, { index: 0, count: 1, seed: 0.25 }, 0) }],
      { x: 0, y: 0 }, k, { w: 900, h: 600, selected: null },
    );
    const second = planStarLabels(
      [host, { ...base, pos: satelliteOrbit({ ...host.pos, radius: host.radius }, { index: 0, count: 1, seed: 0.25 }, 2.5) }],
      { x: 0, y: 0 }, k, { w: 900, h: 600, selected: null },
    );
    expect(first.has("aux")).toBe(false);
    expect(first.get("main")).toEqual(second.get("main"));
    expect(first.get("main")!.y).toBeLessThan(host.pos.y - (host.radius + satelliteRadius(host.radius)) * ORB_SCALE);
    const selected = planStarLabels(
      [host, { ...base, pos: satelliteOrbit({ ...host.pos, radius: host.radius }, { index: 0, count: 1, seed: 0.25 }, 0) }],
      { x: 0, y: 0 }, k, { w: 900, h: 600, selected: "aux" },
    );
    expect(selected.has("aux")).toBe(true);
    expect(selected.get("main")).toEqual(first.get("main"));
  });

  it("lets an aux started alone fly independently, then combines once the host also runs", () => {
    const stopped = { status: { state: "stopped" } };
    const running = { status: { state: "running" } };
    const alone = resolveSatellites([
      { id: "main", ...stopped },
      { id: "aux", parentId: "main", ...running },
    ]);
    expect(alone.has("aux")).toBe(false);
    const combined = resolveSatellites([
      { id: "main", ...running },
      { id: "aux", parentId: "main", ...running },
    ]);
    expect(combined.get("aux")).toBe("main");
    const parked = resolveSatellites([
      { id: "main", ...stopped },
      { id: "aux", parentId: "main", ...stopped },
    ]);
    expect(parked.get("aux")).toBe("main");
  });
});
