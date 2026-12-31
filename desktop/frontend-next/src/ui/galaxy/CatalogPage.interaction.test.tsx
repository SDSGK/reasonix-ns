// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "./../testkit";
import { CatalogPage } from "./CatalogPage";
import type { GalaxyProject } from "./types";

const project = (id: string, over: Partial<GalaxyProject> = {}): GalaxyProject => ({
  id, source: "console", name: id, group: id.toUpperCase(), dir: `/${id}`,
  type: "boot", status: { state: "stopped", listening: false },
  usage: { count: 1, score: 1 }, port: 8080, enabled: true, runnable: true, ...over,
} as GalaxyProject);

// Groups A..E sort alphabetically by label in the opposite order from the live
// states (B running, C starting, D building, A/E stopped by activity).
const alpha = project("alpha", { usage: { count: 100, score: 10 } });
const stoppedBeta = project("beta", { usage: { count: 5, score: 1 } });
const runningBeta = project("beta", { status: { state: "running", listening: true }, usage: { count: 5, score: 1 } });
const gamma = project("gamma", { status: { state: "starting", listening: false }, usage: { count: 2, score: 2 }, type: "web" });
const delta = project("delta", { build: { running: true }, usage: { count: 3, score: 3 } });
const epsilon = project("epsilon", { usage: { count: 4, score: 9 } });
const zeta = project("zeta", { usage: { count: 0, score: 0 } });

const all = [alpha, runningBeta, gamma, delta, epsilon];

const rowOrder = () =>
  Array.from(document.querySelectorAll("tbody tr[data-project]")).map((r) => r.getAttribute("data-project"));
const groupOrder = () =>
  Array.from(document.querySelectorAll("tbody tr.studio-galaxy-group .studio-galaxy-group-name")).map((el) => el.textContent);
const sortSelect = () => screen.getByLabelText("排序方式") as HTMLSelectElement;
const setSort = (value: string) => fireEvent.change(sortSelect(), { target: { value } });

const setup = (projects: GalaxyProject[] = all) => {
  const onLaunch = vi.fn();
  const onRecall = vi.fn();
  const onOpenDetail = vi.fn();
  const onOpenLogs = vi.fn();
  const view = render(<CatalogPage projects={projects} onLaunch={onLaunch} onRecall={onRecall}
    onOpenDetail={onOpenDetail} onOpenLogs={onOpenLogs} />);
  return { view, onLaunch, onRecall, onOpenDetail, onOpenLogs };
};

const rerender = (view: ReturnType<typeof render>, projects: GalaxyProject[]) => {
  view.rerender(<CatalogPage projects={projects} onLaunch={() => {}} onRecall={() => {}}
    onOpenDetail={() => {}} onOpenLogs={() => {}} />);
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("catalog running-on-top sort", () => {
  it("defaults to running → starting → building → active, and lifts busy groups to the top", () => {
    setup();
    expect(sortSelect().value).toBe("live");
    expect(rowOrder()).toEqual(["beta", "gamma", "delta", "alpha", "epsilon"]);
    expect(groupOrder()).toEqual(["BETA", "GAMMA", "DELTA", "ALPHA", "EPSILON"]);
  });

  it("keeps the original active order inside the same run priority", () => {
    setup([alpha, project("alpha2", { group: "ALPHA", usage: { count: 5, score: 2 } }), runningBeta]);
    expect(groupOrder()).toEqual(["BETA", "ALPHA"]);
    expect(rowOrder()).toEqual(["beta", "alpha", "alpha2"]);
  });

  it("lifts busy groups in the type view as well", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "按类型" }));
    expect(groupOrder()).toEqual(["Spring Boot", "前端工程"]);
    expect(rowOrder()).toEqual(["beta", "delta", "alpha", "epsilon", "gamma"]);
  });

  it("respects a manual sort choice instead of forcing live state first", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "按类型" })); // one section with several projects

    setSort("active");
    expect(rowOrder()).toEqual(["alpha", "epsilon", "delta", "beta", "gamma"]);

    setSort("name");
    expect(rowOrder()).toEqual(["alpha", "beta", "delta", "epsilon", "gamma"]);

    setSort("uses");
    expect(rowOrder()).toEqual(["alpha", "beta", "epsilon", "delta", "gamma"]);

    setSort("live");
    expect(rowOrder()).toEqual(["beta", "delta", "alpha", "epsilon", "gamma"]);
    fireEvent.click(screen.getByRole("button", { name: "按文件夹" }));
    expect(groupOrder()).toEqual(["BETA", "GAMMA", "DELTA", "ALPHA", "EPSILON"]);
  });

  it("reorders as soon as a project starts, starts up, or is recalled", () => {
    const { view } = setup([alpha, stoppedBeta, gamma, delta, epsilon]);
    expect(rowOrder()).toEqual(["gamma", "delta", "alpha", "beta", "epsilon"]);

    rerender(view, [alpha, gamma, delta, epsilon, project("beta", {
      status: { state: "starting", listening: false }, usage: { count: 5, score: 1 },
    })]);
    expect(rowOrder()).toEqual(["beta", "gamma", "delta", "alpha", "epsilon"]);

    rerender(view, [alpha, runningBeta, gamma, delta, epsilon]);
    expect(rowOrder()).toEqual(["beta", "gamma", "delta", "alpha", "epsilon"]);
    expect(groupOrder()).toEqual(["BETA", "GAMMA", "DELTA", "ALPHA", "EPSILON"]);

    rerender(view, [alpha, stoppedBeta, gamma, delta, epsilon]);
    expect(rowOrder()).toEqual(["gamma", "delta", "alpha", "beta", "epsilon"]);
    expect(groupOrder()).toEqual(["GAMMA", "DELTA", "ALPHA", "BETA", "EPSILON"]);
  });

  it("recalls via the row action and drops the project on the parent state update", () => {
    const { view, onRecall } = setup();
    expect(rowOrder()[0]).toBe("beta");
    fireEvent.click(screen.getByRole("button", { name: "停止 beta" }));
    expect(onRecall).toHaveBeenCalledWith(runningBeta);
    rerender(view, [alpha, stoppedBeta, gamma, delta, epsilon]);
    expect(rowOrder()[0]).not.toBe("beta");
    expect(groupOrder()).toEqual(["GAMMA", "DELTA", "ALPHA", "BETA", "EPSILON"]);
    expect(rowOrder().at(-1)).toBe("epsilon");
  });

  it("places the search field inside the query conditions below the status filters", () => {
    setup();
    const toolbar = document.querySelector(".studio-galaxy-panel")!;
    const search = screen.getByLabelText("搜索项目");
    expect(toolbar.contains(search)).toBe(true);
    expect(document.querySelector(".studio-galaxy-search")).toBeNull();
    const statusGroup = screen.getByRole("group", { name: "状态筛选" });
    expect(statusGroup.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps search, filters and scroll position while reordering on status changes", () => {
    const { view } = setup([alpha, stoppedBeta, gamma, delta, epsilon, zeta]);
    const search = screen.getByLabelText("搜索项目") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "a" } }); // excludes epsilon
    fireEvent.click(screen.getByRole("button", { name: /Spring Boot/ })); // excludes gamma
    const statusGroup = screen.getByRole("group", { name: "状态筛选" });
    const allStatus = within(statusGroup).getByRole("button", { name: /全部/ });
    expect(allStatus.getAttribute("aria-pressed")).toBe("true");
    const wrap = document.querySelector(".studio-galaxy-table-wrap") as HTMLElement;
    wrap.scrollTop = 120;
    expect(rowOrder()).toEqual(["delta", "alpha", "beta", "zeta"]);

    rerender(view, [project("alpha", { status: { state: "running", listening: true }, usage: { count: 100, score: 10 } }),
      runningBeta, gamma, delta, epsilon, zeta]);
    expect(rowOrder()).toEqual(["alpha", "beta", "delta", "zeta"]);
    expect(rowOrder()).not.toContain("epsilon");
    expect(rowOrder()).not.toContain("gamma");
    expect(search.value).toBe("a");
    expect(screen.getByRole("button", { name: /Spring Boot/ }).getAttribute("aria-pressed")).toBe("true");
    expect(within(statusGroup).getByRole("button", { name: /全部/ }).getAttribute("aria-pressed")).toBe("true");
    expect(wrap.scrollTop).toBe(120);
  });
});
