// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { auxStartTargets, auxStopTargets, clearGalaxySnapshotCache, GalaxyView, resolveWorkspaceProject, workspaceInspectRoots, workspaceNameMap, withWorkspaceParents, workspaceParentMap } from "./GalaxyView";
import { chooseFpsTier, FOCUS_ZOOM, focusEase, GalaxyCanvas } from "./GalaxyCanvas";
import type { GalaxyCanvasHandle } from "./GalaxyCanvas";
import type { ConsolePort } from "../../port/console";
import type { GalaxyProject } from "./types";
import { ORB_LIGHT_ANGLE, ORB_STYLE_COUNT, createOrbSpriteCaches, orbSprite, orbStyleOf, paintAura, paintParticles, paintTrack } from "./galaxy-orb-sprite";
import type { MotionParticle, TrackPoint } from "./canvasMath";

const star = (id: string, dir: string, over: Partial<GalaxyProject> = {}): GalaxyProject => ({
  id, source: "workspace", name: id.split("/").pop() || id, group: dir, dir,
  type: "web", enabled: true, runnable: true, port: 3910,
  status: { state: "stopped", listening: false }, usage: { count: 0, score: 0 },
  ...over,
} as GalaxyProject);

const fakePort = (over: Partial<ConsolePort>): ConsolePort => ({
  listProjects: vi.fn(async () => ({ projects: [] })),
  externalServices: vi.fn(async () => ({ services: [] })),
  inspectPaths: vi.fn(async () => ({ projects: [] })),
  getSettings: vi.fn(async () => ({}) as never),
  getProjectConfig: vi.fn(async () => ({})),
  detectToolchain: vi.fn(async () => ({}) as never),
  subscribeEvents: vi.fn(() => () => {}),
  listJobs: vi.fn(async () => []),
  ...over,
} as unknown as ConsolePort);

beforeEach(() => {
  clearGalaxySnapshotCache();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("workspace primary and auxiliary star names", () => {
  it("tags primary and granted folders from extraRoots", () => {
    const roots = workspaceInspectRoots([{
      root: "/work/audio-analysis-ui",
      name: "audio-analysis-ui",
      workspaceRoots: ["/work/audio-analysis-ui"],
      extraRoots: ["/work/audio-analysis-backend"],
    }]);
    expect(roots).toEqual(["/work/audio-analysis-ui", "/work/audio-analysis-backend"]);
    const names = workspaceNameMap([{
      root: "/work/audio-analysis-ui",
      name: "audio-analysis-ui",
      workspaceRoots: ["/work/audio-analysis-ui"],
      extraRoots: ["/work/audio-analysis-backend"],
    }], {});
    expect(names.get("/work/audio-analysis-ui")).toBe("audio-analysis-ui");
    expect(names.get("/work/audio-analysis-backend")).toBe("audio-analysis-ui（辅）");
  });

  it("labels auxiliary folders with their primary's name and leaves plain workspaces untagged", () => {
    const names = workspaceNameMap([
      { root: "/work/front", name: "front", extraRoots: ["/work/api", "/work/admin"] },
      { root: "/work/solo", name: "solo", workspaceRoots: ["/work/solo"] },
    ], { "/work/front": "项目甲" });
    expect(names.get("/work/front")).toBe("项目甲");
    expect(names.get("/work/api")).toBe("项目甲（辅1）");
    expect(names.get("/work/admin")).toBe("项目甲（辅2）");
    expect(names.get("/work/solo")).toBe("solo");
  });

  it("keeps the auxiliary tag even when the folder is also a remembered workspace", () => {
    const names = workspaceNameMap([
      { root: "/work/gx-remote-desk", name: "gx-remote-desk" },
      { root: "/work/gx-remote-ui", name: "gx-remote-ui", extraRoots: ["/work/gx-remote-desk"] },
    ], {});
    expect(names.get("/work/gx-remote-ui")).toBe("gx-remote-ui");
    expect(names.get("/work/gx-remote-desk")).toBe("gx-remote-ui（辅）");
  });
});

describe("workspace running state from socket ownership", () => {
  const listeners = [{ dir: "/work/app-a", pid: 100, port: 3910 }];

  it("marks the owning project running from its listener cwd", () => {
    const a = resolveWorkspaceProject(star("a", "/work/app-a"), listeners, true);
    expect(a.status.state).toBe("running");
    expect(a.status.pid).toBe(100);
  });

  it("turns a same-port sibling's inherited running state into conflict naming the owner", () => {
    // InspectProject's PortOwners fallback reports A's PID as B's status.
    const b = resolveWorkspaceProject(
      star("b", "/work/app-b", { status: { state: "running", pid: 100, listening: true } }),
      listeners, true,
    );
    expect(b.status.state).toBe("conflict");
    expect(b.status.pid).toBeUndefined();
    expect(b.status.owners).toEqual([100]);
    expect(b.port).toBe(3910);
    expect(b.warnings?.join(" ")).toContain("端口 3910 被 app-a (PID 100) 占用");
  });

  it("keeps running without a conflict when the kernel matched the port's response to this project", () => {
    const b = resolveWorkspaceProject(
      star("b", "/work/app-b", { status: { state: "running", pid: 100, listening: true, externalMatch: true } }),
      listeners, true,
    );
    expect(b.status.state).toBe("running");
    expect(b.warnings ?? []).toEqual([]);
  });

  it("keeps running when this project's own process.json PID is alive", () => {
    const b = resolveWorkspaceProject(
      star("b", "/work/app-b", { status: { state: "running", pid: 200, listening: true, since: "2026-12-24T10:00:00Z" } }),
      listeners, true,
    );
    expect(b.status.state).toBe("running");
    expect(b.status.pid).toBe(200);
  });

  it("does not overwrite status when the external probe failed", () => {
    const b = resolveWorkspaceProject(
      star("b", "/work/app-b", { status: { state: "running", pid: 100, listening: true } }),
      [], false,
    );
    expect(b.status.state).toBe("running");
  });
});

describe("GalaxyView first paint and port conflict", () => {
  it("paints console stars before the external/inspect probes finish", async () => {
    let releaseExternal!: () => void;
    const externalGate = new Promise<void>((resolve) => { releaseExternal = resolve; });
    const port = fakePort({
      listProjects: vi.fn(async () => ({
        projects: [star("console", "/work/console", { id: "console", source: "console" })],
      })),
      externalServices: vi.fn(async () => { await externalGate; return { services: [] }; }),
      inspectPaths: vi.fn(async () => { await externalGate; return { projects: [] }; }),
    });
    render(createElement(GalaxyView, { port, workspaces: [{ root: "/work/ws" }], onClose: () => {} }));
    expect(await screen.findByText("console")).toBeTruthy();
    expect(port.inspectPaths).not.toHaveBeenCalled();
    releaseExternal();
    await Promise.resolve();
  });

  it("shows conflict instead of running for a sibling configured on the same port", async () => {
    const port = fakePort({
      externalServices: vi.fn(async () => ({ services: [{ dir: "/work/app-a", pid: 100, port: 3910 }] })),
      inspectPaths: vi.fn(async () => ({ projects: [
        star("a", "/work/app-a", { status: { state: "running", pid: 100, listening: true } }),
        star("b", "/work/app-b", { status: { state: "running", pid: 100, listening: true } }),
      ] })),
    });
    render(createElement(GalaxyView, { port, workspaces: [{ root: "/work/app-a" }, { root: "/work/app-b" }], onClose: () => {} }));
    expect(await screen.findByRole("status")).toBeTruthy();
    await vi.waitFor(() => {
      expect(screen.getAllByRole("status").some((el) => el.textContent?.includes("端口 3910 被 app-a (PID 100) 占用"))).toBe(true);
    });
    expect(port.getSettings).not.toHaveBeenCalled();
    expect(port.detectToolchain).not.toHaveBeenCalled();
  });
});

describe("workspace primary and auxiliary satellite parentId", () => {
  it("points auxiliary folders at the primary project in the same inspect batch", () => {
    const workspaces = [{ root: "/work/front", name: "front", extraRoots: ["/work/api", "/work/admin"] }];
    const projects = [
      star("front-id", "/work/front"),
      star("api-id", "/work/api"),
      star("admin-id", "/work/admin"),
      star("other-id", "/work/solo"),
    ];
    expect([...workspaceParentMap(workspaces, projects)]).toEqual([
      ["api-id", "front-id"], ["admin-id", "front-id"],
    ]);
    const result = withWorkspaceParents(workspaces, projects);
    expect(result.map((p) => p.parentId)).toEqual([undefined, "front-id", "front-id", undefined]);
    // Original inspect items are not mutated.
    expect(projects[1].parentId).toBeUndefined();
  });

  it("leaves parentId unset when the primary folder is absent from res.projects", () => {
    const workspaces = [{ root: "/work/missing-main", extraRoots: ["/work/api"] }];
    const projects = [star("api-id", "/work/api")];
    expect(workspaceParentMap(workspaces, projects).size).toBe(0);
    expect(withWorkspaceParents(workspaces, projects)[0].parentId).toBeUndefined();
  });

  it("treats trailing slashes and letter case as the same directory", () => {
    const workspaces = [{ root: "/Work/Front/", extraRoots: ["/work/api"] }];
    const projects = [star("front-id", "/work/front"), star("api-id", "/work/api")];
    expect(withWorkspaceParents(workspaces, projects)[1].parentId).toBe("front-id");
  });
});

describe("GalaxyCanvas planet and satellite layout", () => {
  it("draws satellites around their host without taking slots, and clicks them at their drawn position", () => {
    const noop = () => {};
    const texts: string[] = [];
    const rects: { cx: number; cy: number; w: number }[] = [];
    let tx = 0, ty = 0, rot = 0;
    const stack: [number, number, number][] = [];
    const ctx = {
      texts, setTransform: noop, clearRect: noop, fillRect: noop,
      save: () => stack.push([tx, ty, rot]),
      restore: () => { [tx, ty, rot] = stack.pop() ?? [0, 0, 0]; },
      translate: (dx: number, dy: number) => { tx += dx; ty += dy; },
      rotate: (a: number) => { rot += a; },
      scale: noop,
      drawImage: (_img: unknown, x: number, y: number, w: number, h: number) => {
        if (w > 2) {
          const cx = x + w / 2, cy = y + h / 2;
          rects.push({ cx: tx + cx * Math.cos(rot) - cy * Math.sin(rot), cy: ty + cx * Math.sin(rot) + cy * Math.cos(rot), w });
        }
      },
      createRadialGradient: () => ({ addColorStop: noop }),
      beginPath: noop, arc: noop, fill: noop, stroke: noop, ellipse: noop, clip: noop,
      moveTo: noop, lineTo: noop, setLineDash: noop,
      strokeText: (t: string) => texts.push(t), fillText: (t: string) => texts.push(t),
      globalAlpha: 1, globalCompositeOperation: "source-over", fillStyle: "",
      strokeStyle: "", lineWidth: 1, font: "", textAlign: "center", lineJoin: "round",
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    const onSelect = vi.fn();
    const projects = [
      star("main", "/work/front", { name: "主项目", usage: { count: 5, score: 5 }, dependsOn: ["lib"] }),
      star("aux", "/work/api", { name: "语义分析（辅）", parentId: "main", usage: { count: 1, score: 1 } }),
      star("lib", "/work/lib", { name: "依赖库", usage: { count: 1, score: 1 } }),
    ];
    render(createElement(GalaxyCanvas, { projects, onSelect, reducedMotion: true }));
    frames.splice(0).forEach((cb) => cb(0));
    // Only the host owns a home/orbit slot; both moons are drawn around it.
    expect(texts).toContain("1 颗恒星");
    expect(texts).toContain("主项目");
    // Both the auxiliary folder and the dependency orbit as moons; their names
    // stay hidden until the reader clicks one.
    expect(texts).not.toContain("语义分析（辅）");
    expect(texts).not.toContain("依赖库");
    const smallest = Math.min(...rects.map((r) => r.w));
    const moon = rects.find((r) => Math.abs(r.w - smallest) < 1e-6)!;
    const canvas = screen.getByTestId("galaxy-canvas");
    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: moon.cx, clientY: moon.cy });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: moon.cx, clientY: moon.cy });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(["aux", "lib"]).toContain(onSelect.mock.calls[0][0]);
  });
});

describe("launching a primary with its auxiliary folders", () => {
  const stopped = star("main", "/work/front", { status: { state: "stopped", listening: false } });
  const aux = star("aux", "/work/api", { parentId: "main", status: { state: "stopped", listening: false } });
  const runningAux = star("aux2", "/work/extra", { parentId: "main", status: { state: "running", listening: true } });
  const other = star("other", "/work/other", { status: { state: "stopped", listening: false } });

  it("starts only stopped auxiliary folders of the clicked primary", () => {
    expect(auxStartTargets([stopped, aux, runningAux, other], "main").map((p) => p.id)).toEqual(["aux"]);
    expect(auxStartTargets([stopped, aux, runningAux, other], "aux")).toEqual([]);
  });

  it("recalls only live auxiliary folders of the clicked primary", () => {
    expect(auxStopTargets([stopped, aux, runningAux, other], "main").map((p) => p.id)).toEqual(["aux2"]);
    expect(auxStopTargets([runningAux, aux], "aux2")).toEqual([]);
  });

  it("recalls the primary and its live auxiliary folders together", async () => {
    const main = star("main", "/work/front", { name: "main", status: { state: "running", pid: 1, listening: true, since: "2026-12-25T10:00:00Z" } });
    const liveAux = star("aux", "/work/api", { name: "aux", parentId: "main", status: { state: "running", pid: 2, listening: true, since: "2026-12-25T10:00:00Z" } });
    const idleAux = star("aux2", "/work/extra", { name: "aux2", parentId: "main", status: { state: "stopped", listening: false } });
    const stopPath = vi.fn(async (_dir: string) => {});
    const port = fakePort({ listProjects: vi.fn(async () => ({ projects: [main, liveAux, idleAux] })), stopPath });
    render(createElement(GalaxyView, { port, workspaces: [], onClose: () => {} }));
    fireEvent.click(await screen.findByRole("button", { name: "目录" }));
    fireEvent.click(await screen.findByRole("button", { name: "停止 main" }));
    await vi.waitFor(() => expect(stopPath).toHaveBeenCalledTimes(2));
    expect(stopPath.mock.calls.map((c) => c[0]).sort()).toEqual(["/work/api", "/work/front"]);
  });
});

describe("the wordmark in the navigation bar", () => {
  it("centers the artistic wordmark in the top bar, not on the canvas", () => {
    const { container } = render(createElement(GalaxyView, {
      port: fakePort({}), workspaces: [], onClose: () => {},
    }));
    const bar = container.querySelector(".studio-galaxy-view-bar")!;
    const brand = screen.getByTestId("galaxy-brand");
    expect(bar.contains(brand)).toBe(true);
    expect(brand.querySelector(".studio-galaxy-name")).not.toBeNull();
    expect(brand.textContent).toContain("PROJECT");
    expect(brand.textContent).toContain("星图");
    const css = import.meta.glob("./galaxy-view.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const rule = css["./galaxy-view.css"]!.match(/\.studio-galaxy-view-brand\s*\{([^}]*)\}/)![1];
    expect(rule).toMatch(/position:\s*absolute/);
    expect(rule).toMatch(/justify-content:\s*center/);
    expect(rule).toMatch(/inset:\s*calc\(var\(--chrome-h/);
    expect(rule).toMatch(/pointer-events:\s*none/);
  });
});

describe("stop all from the top bar", () => {
  it("recalls every running project after a two-step confirmation", async () => {
    const stopPath = vi.fn(async () => {});
    const running = (id: string, dir: string) => star(id, dir, {
      status: { state: "running", pid: 1, listening: true, since: "2026-12-25T10:00:00Z" },
    });
    const port = fakePort({
      listProjects: vi.fn(async () => ({ projects: [running("a", "/work/a"), running("b", "/work/b")] })),
      stopPath,
    });
    render(createElement(GalaxyView, { port, workspaces: [{ root: "/work/a" }, { root: "/work/b" }], onClose: () => {} }));
    fireEvent.click(await screen.findByRole("button", { name: "停止所有项目" }));
    expect(stopPath).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "确认停止所有项目？" }));
    await vi.waitFor(() => expect(stopPath).toHaveBeenCalledTimes(2));
  });
});

describe("galaxy top bar", () => {
  it("uses a return-to-workspace label, drops the close icon and lights the active tab", async () => {
    const port = fakePort({ listProjects: vi.fn(async () => ({ projects: [] })) });
    render(createElement(GalaxyView, { port, workspaces: [{ root: "/work/a" }], onClose: () => {} }));
    const back = await screen.findByRole("button", { name: /返回工作区/ });
    expect(back.querySelector("svg")).not.toBeNull();
    expect(back.textContent).toContain("返回工作区");
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    const home = screen.getByRole("button", { name: "星系" });
    expect(home.className).toContain("on");
    expect(home.getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "目录" }));
    expect(screen.getByRole("button", { name: "目录" }).getAttribute("aria-current")).toBe("page");
    const styles = import.meta.glob(["./galaxy-view.css", "./galaxy.css"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const viewCss = styles["./galaxy-view.css"] ?? "";
    expect(viewCss).toMatch(/\.studio-galaxy-view[^{]*\{[^}]*color-scheme:\s*dark/);
    expect(viewCss).toMatch(/\.studio-galaxy-view-tabs button,\s*\.studio-galaxy-view-tabs button \*\s*\{[^}]*cursor:\s*pointer/);
    const active = styles["./galaxy-view.css"]!.match(/\.studio-galaxy-view-tabs button\.on\s*\{[^}]*\}/)?.[0] ?? "";
    expect(active).toMatch(/box-shadow/);
    expect(active).toMatch(/font-weight:\s*600/);
    const galaxyCss = styles["./galaxy.css"]!;
    expect(galaxyCss).toMatch(/@keyframes galaxy-logo-arrive/);
    expect(galaxyCss).toMatch(/@keyframes galaxy-logo-bloom/);
    expect(galaxyCss).toMatch(/galaxy-logo-shimmer[\s\S]*galaxy-logo-bloom/);
    expect(galaxyCss).toMatch(/data-entering[\s\S]*galaxy-logo-arrive/);
  });
});

describe("captain manual statistics", () => {
  it("reports real project, group, running, launch, satellite and conflict counts", async () => {
    const port = fakePort({
      listProjects: vi.fn(async () => ({ projects: [
        star("a", "/work/a", { group: "front", status: { state: "running", pid: 1, listening: true }, usage: { count: 7, score: 1 } }),
        star("b", "/work/b", { group: "back", parentId: "a", status: { state: "conflict", listening: true }, usage: { count: 3, score: 1 } }),
        star("c", "/work/c", { group: "front", usage: { count: 2, score: 0 } }),
      ] })),
    });
    render(createElement(GalaxyView, { port, workspaces: [{ root: "/work/a" }], onClose: () => {} }));
    fireEvent.click(await screen.findByRole("button", { name: "手册" }));
    const panel = screen.getByLabelText("舰长手册");
    const values = [...panel.querySelectorAll(".studio-galaxy-stat")].map((el) => el.querySelector("b")?.textContent);
    expect(values).toEqual(["3", "2", "1", "12", "1", "1"]);
  });
});

describe("focus camera transition", () => {
  it("eases from the current view to the target instead of snapping", () => {
    expect(focusEase(0)).toBe(0);
    expect(focusEase(0.5)).toBeCloseTo(0.5, 6);
    expect(focusEase(1)).toBe(1);
    let prev = -1;
    for (let i = 0; i <= 20; i++) {
      const v = focusEase(i / 20);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    expect(FOCUS_ZOOM).toBe(3.4);
  });
});

describe("adaptive galaxy paint tiers", () => {
  it("holds 60fps while the draw stays within the 16.7ms budget", () => {
    expect(chooseFpsTier(0, 60)).toBe(60);
    expect(chooseFpsTier(8, 60)).toBe(60);
    expect(chooseFpsTier(14.1, 60)).toBe(60);
  });

  it("steps 60 -> 30 -> 15 as sustained draw cost or rAF gaps exceed the budget", () => {
    expect(chooseFpsTier(15, 60)).toBe(30);
    expect(chooseFpsTier(6, 60, 60, 33.3)).toBe(30);
    expect(chooseFpsTier(30, 30)).toBe(15);
    expect(chooseFpsTier(10, 30, 60, 66.7)).toBe(15);
    expect(chooseFpsTier(100, 15)).toBe(15);
  });

  it("recovers one tier at a time with hysteresis and respects the low-core cap", () => {
    expect(chooseFpsTier(20, 15)).toBe(15);
    expect(chooseFpsTier(16, 15)).toBe(30);
    expect(chooseFpsTier(10, 30)).toBe(30);
    expect(chooseFpsTier(8, 30)).toBe(60);
    expect(chooseFpsTier(4, 30, 30)).toBe(30);
    expect(chooseFpsTier(4, 15, 30)).toBe(30);
  });

  it("gates upgrades on healthy rAF cadence so dropped frames do not oscillate", () => {
    expect(chooseFpsTier(4, 60, 60, 16.7)).toBe(60);
    expect(chooseFpsTier(4, 30, 60, 33.3)).toBe(30);
    expect(chooseFpsTier(4, 15, 60, 66.7)).toBe(15);
  });

  it("exposes the active tier on data-fps and the imperative handle", () => {
    const noop = () => {};
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      setTransform: noop, clearRect: noop, save: noop, restore: noop, fillRect: noop,
      drawImage: noop, createRadialGradient: () => ({ addColorStop: noop }),
      beginPath: noop, arc: noop, fill: noop, stroke: noop, ellipse: noop, clip: noop,
      moveTo: noop, lineTo: noop, strokeText: noop, fillText: noop,
      globalAlpha: 1, globalCompositeOperation: "source-over", fillStyle: "",
      strokeStyle: "", lineWidth: 1, font: "", textAlign: "center", lineJoin: "round",
    } as unknown as CanvasRenderingContext2D);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    const ref = { current: null as GalaxyCanvasHandle | null };
    render(createElement(GalaxyCanvas, { ref, projects: [] }));
    const canvas = screen.getByTestId("galaxy-canvas");
    expect(canvas.dataset.fps).toBe("60");
    expect(ref.current?.fps()).toBe(60);
    frames.splice(0).forEach((cb) => cb(0));
    expect(canvas.dataset.fps).toBe("60");
  });

  it("draws every rAF at 60fps and degrades to 30/15 under sustained draw cost", () => {
    const noop = () => {};
    let draws = 0;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      setTransform: noop, clearRect: () => { draws++; }, save: noop, restore: noop, fillRect: noop,
      translate: noop, rotate: noop, scale: noop,
      drawImage: noop, createRadialGradient: () => ({ addColorStop: noop }),
      beginPath: noop, arc: noop, fill: noop, stroke: noop, ellipse: noop, clip: noop,
      moveTo: noop, lineTo: noop, strokeText: noop, fillText: noop,
      globalAlpha: 1, globalCompositeOperation: "source-over", fillStyle: "",
      strokeStyle: "", lineWidth: 1, font: "", textAlign: "center", lineJoin: "round",
    } as unknown as CanvasRenderingContext2D);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    let perfClock = 0, costPerCall = 2;
    vi.spyOn(performance, "now").mockImplementation(() => (perfClock += costPerCall));
    render(createElement(GalaxyCanvas, { projects: [] }));
    const canvas = screen.getByTestId("galaxy-canvas");
    let rafNow = 1000;
    const step = (count: number) => {
      for (let i = 0; i < count; i++) {
        rafNow += 1000 / 60;
        frames.splice(0).forEach((cb) => cb(rafNow));
      }
    };
    draws = 0; step(20);
    expect(draws).toBeGreaterThanOrEqual(18);
    expect(canvas.dataset.fps).toBe("60");
    costPerCall = 18; // 18ms per draw() busts the 16.7ms budget
    step(20);
    expect(canvas.dataset.fps).toBe("30");
    costPerCall = 36; // 36ms per draw() busts the 33.3ms budget
    step(80);
    expect(canvas.dataset.fps).toBe("15");
    costPerCall = 2; // fast again: recover one tier at a time
    step(240);
    expect(canvas.dataset.fps).toBe("60");
  });
});

describe("detail telemetry and log tail", () => {
  const running = (id: string, since?: string) => star(id, `/work/${id}`, {
    status: { state: "running", pid: 57775, listening: true, ...(since ? { since } : {}) },
  });
  const sample = (over: Record<string, unknown> = {}) => ({
    pid: 57775, cpuPercent: 12.5, rssMb: 420.4, threads: 30, uptimeSec: 120,
    heap: { usedMb: 100, committedMb: 256, metaUsedMb: 40, metaMaxMb: 200, gcCount: 5 },
    history: { cpu: [], rss: [], heap: [] },
    ...over,
  });

  it("polls port.metrics on the detail page and accumulates aligned history", async () => {
    vi.useFakeTimers();
    try {
      const answers = [
        sample(),
        sample({ cpuPercent: null, rssMb: 430, heap: null, threads: null }),
        sample({ cpuPercent: 25, rssMb: 450, heap: { usedMb: 120, committedMb: 256, metaUsedMb: 42, metaMaxMb: 200, gcCount: 7 } }),
      ];
      let n = 0;
      const metrics = vi.fn(async () => answers[Math.min(answers.length - 1, n++)]);
      const port = fakePort({
        listProjects: vi.fn(async () => ({ projects: [running("a")] })),
        metrics,
      });
      render(createElement(GalaxyView, { port, workspaces: [], onClose: () => {} }));
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      fireEvent.click(screen.getAllByTitle("选中 a")[0]);
      fireEvent.click(screen.getByTestId("galaxy-detail"));
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(metrics).toHaveBeenCalledWith("a");
      expect(screen.getByText("12.5")).toBeTruthy();
      expect(screen.getByLabelText("健康度 13%")).toBeTruthy();

      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(metrics).toHaveBeenCalledTimes(2);
      // A missing CPU sample must show as an empty ring, not 100%.
      expect(screen.getByLabelText("健康度 0%")).toBeTruthy();

      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      const cpuTrend = screen.getByLabelText("cpu 趋势");
      const points = cpuTrend.querySelector("polyline")?.getAttribute("points")?.split(" ") ?? [];
      // The null CPU sample is a gap at its own x, not a shifted point.
      expect(points).toHaveLength(2);
      expect(Number(points[1].split(",")[0])).toBe(100);
      expect(screen.getByLabelText("rss 趋势").querySelector("polyline")?.getAttribute("points")?.split(" ")).toHaveLength(3);
      expect(screen.getByLabelText("heap 趋势").querySelector("polyline")?.getAttribute("points")?.split(" ")).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows an empty CPU ring and an external-start note when telemetry is unavailable", async () => {
    const port = fakePort({
      listProjects: vi.fn(async () => ({ projects: [running("ext")] })),
      metrics: vi.fn(async () => { throw new Error("no process.json"); }),
    });
    render(createElement(GalaxyView, { port, workspaces: [], onClose: () => {} }));
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getAllByTitle("选中 ext")[0]);
    fireEvent.click(screen.getByTestId("galaxy-detail"));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByLabelText("健康度 0%")).toBeTruthy();
    expect(screen.getByText(/控制台外启动/)).toBeTruthy();
  });

  it("loads the log tail once per source and drops out-of-order responses", async () => {
    let releaseFirst!: (text: string) => void;
    const firstGate = new Promise<string>((resolve) => { releaseFirst = resolve; });
    const logSources = vi.fn(async () => ({ sources: [
      { id: "console.log", label: "console.log", path: "/logs/a/console.log", managed: true, size: 14145 },
      { id: "build.log", label: "build.log", path: "/logs/a/build.log", managed: true, size: 2255 },
    ] }));
    const logTail = vi.fn(async (path: string) =>
      path.endsWith("console.log") ? firstGate : "BUILD SUCCESS");
    const port = fakePort({
      listProjects: vi.fn(async () => ({ projects: [running("a", "2026-12-23T07:51:28Z")] })),
      logSources, logTail,
    });
    render(createElement(GalaxyView, { port, workspaces: [], onClose: () => {} }));
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getAllByTitle("选中 a")[0]);
    fireEvent.click(screen.getByTestId("galaxy-logs"));
    await act(async () => { await Promise.resolve(); });
    expect(logSources).toHaveBeenCalledTimes(1);
    expect(logTail).toHaveBeenCalledWith("/logs/a/console.log", 400);

    fireEvent.change(screen.getByLabelText("日志源"), { target: { value: "build.log" } });
    await act(async () => { await Promise.resolve(); });
    // The old source's slow answer must never overwrite the active source.
    releaseFirst("2026-12-23 07:51:28.123 INFO Started App");
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText("BUILD SUCCESS")).toBeTruthy();
    expect(screen.queryByText("2026-12-23 07:51:28.123 INFO Started App")).toBeNull();
    expect(logSources).toHaveBeenCalledTimes(1);
  });

  it("distinguishes an external empty managed log from a failed read", async () => {
    const externalPort = fakePort({
      listProjects: vi.fn(async () => ({ projects: [running("ext")] })),
      logSources: vi.fn(async () => ({ sources: [
        { id: "console.log", label: "console.log", path: "/logs/ext/console.log", managed: true, size: 0 },
      ] })),
      logTail: vi.fn(async () => ""),
    });
    render(createElement(GalaxyView, { port: externalPort, workspaces: [], onClose: () => {} }));
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getAllByTitle("选中 ext")[0]);
    fireEvent.click(screen.getByTestId("galaxy-logs"));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText(/控制台外启动，没有托管输出/)).toBeTruthy();

    cleanup();
    const failedPort = fakePort({
      listProjects: vi.fn(async () => ({ projects: [running("a", "2026-12-23T07:51:28Z")] })),
      logSources: vi.fn(async () => ({ sources: [
        { id: "console.log", label: "console.log", path: "/logs/a/console.log", managed: true, size: 14145 },
      ] })),
      logTail: vi.fn(async () => ""),
    });
    render(createElement(GalaxyView, { port: failedPort, workspaces: [], onClose: () => {} }));
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getAllByTitle("选中 a")[0]);
    fireEvent.click(screen.getByTestId("galaxy-logs"));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText(/读取失败/)).toBeTruthy();
  });

  it("bounds history to 60 samples and clears it when the selected project changes", async () => {
    vi.useFakeTimers();
    try {
      let i = 0;
      const metrics = vi.fn(async () => sample({ rssMb: 400 + (i++ % 10) }));
      const port = fakePort({
        listProjects: vi.fn(async () => ({ projects: [running("a"), running("b")] })),
        metrics,
      });
      render(createElement(GalaxyView, { port, workspaces: [], onClose: () => {} }));
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      fireEvent.click(screen.getAllByTitle("选中 a")[0]);
      fireEvent.click(screen.getByTestId("galaxy-detail"));
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      await act(async () => { await vi.advanceTimersByTimeAsync(70 * 2000); });
      expect(metrics.mock.calls.length).toBeGreaterThan(60);
      expect(screen.getByLabelText("rss 趋势").querySelector("polyline")?.getAttribute("points")?.split(" ")).toHaveLength(60);

      fireEvent.click(screen.getAllByRole("button", { name: "← 返回" }).at(-1)!);
      fireEvent.click(screen.getAllByTitle("选中 b")[0]);
      fireEvent.click(screen.getByTestId("galaxy-detail"));
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(screen.getByLabelText("cpu 趋势").querySelector("polyline")).toBeNull();
      expect(metrics).toHaveBeenLastCalledWith("b");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("planet variety, continuous spin and motion effects", () => {
  const noop = () => {};
  const mockCtx = () => ({
    setTransform: noop, clearRect: noop, fillRect: noop, save: noop, restore: noop,
    translate: noop, rotate: noop, scale: noop, drawImage: noop,
    createRadialGradient: () => ({ addColorStop: noop }),
    beginPath: noop, arc: noop, fill: noop, stroke: noop, ellipse: noop, clip: noop,
    moveTo: noop, lineTo: noop, setLineDash: noop, strokeText: noop, fillText: noop,
    globalAlpha: 1, globalCompositeOperation: "source-over", fillStyle: "",
    strokeStyle: "", lineWidth: 1, font: "", textAlign: "center", lineJoin: "round", lineCap: "round",
  } as unknown as CanvasRenderingContext2D);

  it("generates deterministic, varied styles across 40+ projects", () => {
    expect(ORB_STYLE_COUNT).toBeGreaterThanOrEqual(8);
    const styles = new Set<number>();
    for (let i = 0; i < 48; i++) {
      const id = `project-${i}`;
      expect(orbStyleOf(id)).toBe(orbStyleOf(id));
      expect(orbStyleOf(id)).toBeGreaterThanOrEqual(0);
      expect(orbStyleOf(id)).toBeLessThan(ORB_STYLE_COUNT);
      styles.add(orbStyleOf(id));
    }
    expect(styles.size).toBeGreaterThanOrEqual(8);
  });

  it("bakes one sphere per colour/style with no quantised light angle", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(mockCtx());
    const caches = createOrbSpriteCaches();
    expect(ORB_LIGHT_ANGLE).toBeCloseTo(-2.3, 6);
    // Calling with any style returns a stable cached canvas; no angle argument exists
    // to snap the baked lighting by 30 degrees between frames.
    const a = orbSprite(caches, "#4d9fec", true, 3);
    const b = orbSprite(caches, "#4d9fec", true, 3);
    expect(a).toBe(b);
    expect(orbSprite(caches, "#4d9fec", true, 7)).not.toBe(a);
    expect(caches.orb.size).toBe(2);
  });

  it("paints 60s tracks in a few fading bands and particle sparks separately", () => {
    const strokes: string[] = [];
    const ctx = mockCtx();
    vi.spyOn(ctx, "stroke").mockImplementation(() => { strokes.push(String(ctx.strokeStyle)); });
    const track: TrackPoint[] = Array.from({ length: 60 }, (_, i) => ({ x: i * 3, y: i, t: i, w: 0.9 }));
    paintTrack(ctx, track, 60, "#4d9fec", (v) => ({ x: v.x, y: v.y }), 1, true);
    expect(strokes.length).toBeGreaterThan(1);
    expect(strokes.length).toBeLessThanOrEqual(4);
    expect(strokes[0]).toMatch(/^rgba\(/);
    expect(strokes[strokes.length - 1]).toMatch(/^rgba\(/);
    const draws = vi.fn();
    vi.spyOn(ctx, "drawImage").mockImplementation(draws);
    const parts: MotionParticle[] = [{ x: 1, y: 1, vx: 0, vy: 0, age: 0, life: 1, size: 3, color: "#4d9fec", spark: true }];
    paintParticles(ctx, parts, createOrbSpriteCaches(), true, (v) => ({ x: v.x, y: v.y }), 1);
    expect(draws).toHaveBeenCalledTimes(1);
  });

  it("breathes a soft halo with drifting sparks instead of a stroked ring", () => {
    const ctx = mockCtx();
    const stroke = vi.spyOn(ctx, "stroke");
    const arcs = vi.spyOn(ctx, "arc");
    const gradient = vi.spyOn(ctx, "createRadialGradient");
    paintAura(ctx, 40, 30, 12, "#7fd9a6", 1.2, 0.5, true, 0.8);
    expect(stroke).not.toHaveBeenCalled();
    expect(gradient).toHaveBeenCalled();
    expect(arcs.mock.calls.length).toBeGreaterThanOrEqual(7);
  });

  it("only records motion trails for actual flights, never for parked stars on first paint", () => {
    const sources = import.meta.glob("./GalaxyCanvas.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    expect(sources["./GalaxyCanvas.tsx"]).toMatch(/if \(!s\.flying\) \{\s*s\.lastPos = \{ \.\.\.s\.pos \}; s\.track = \[\]; s\.trackDist = 0; continue;/);
    const ctx = mockCtx();
    const clear = vi.spyOn(ctx, "clearRect");
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    const projects = Array.from({ length: 6 }, (_, i) => star(`p-${i}`, `/work/p-${i}`, { status: { state: "stopped", listening: false } }));
    const { rerender } = render(createElement(GalaxyCanvas, { projects }));
    let now = 1000;
    for (let i = 0; i < 12; i++) { now += 1000 / 60; frames.splice(0).forEach((cb) => cb(now)); }
    rerender(createElement(GalaxyCanvas, { projects: projects.map((p) => ({ ...p, usage: { count: 5, score: 1 } })) }));
    for (let i = 0; i < 12; i++) { now += 1000 / 60; frames.splice(0).forEach((cb) => cb(now)); }
    expect(clear).toHaveBeenCalled();
  });

  it("animates 48 planets with particle trails and 60s tracks without breaking the canvas", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(mockCtx());
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
    const projects = Array.from({ length: 48 }, (_, i) => star(`p-${i}`, `/work/p-${i}`, {
      usage: { count: i + 1, score: i % 10 },
      status: { state: i % 3 === 0 ? "running" : "stopped", listening: i % 3 === 0 },
    }));
    render(createElement(GalaxyCanvas, { projects }));
    let now = 1000;
    for (let i = 0; i < 40; i++) {
      now += 1000 / 60;
      frames.splice(0).forEach((cb) => cb(now));
    }
    // Under parallel test load the adaptive tier may step down to 30/15.
    expect(["60", "30", "15"]).toContain(screen.getByTestId("galaxy-canvas").dataset.fps);
  });
});
