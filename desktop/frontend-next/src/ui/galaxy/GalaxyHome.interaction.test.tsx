// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "./../testkit";
import { GalaxyHome } from "./GalaxyHome";
import type { GalaxyProject } from "./types";

const project = (id: string, over: Partial<GalaxyProject> = {}): GalaxyProject => ({
  id, source: "console", name: id, group: "demo", dir: "/" + id,
  type: "boot", status: { state: "stopped", listening: false }, usage: { count: 0, score: 0 },
  port: 8080, enabled: true, runnable: true, ...over,
} as GalaxyProject);

const stopped = project("alpha", { usage: { count: 3, score: 2 } });
const running = project("beta", { status: { state: "running", listening: true }, usage: { count: 7, score: 5 }, port: 9090 });

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const setup = (projects: GalaxyProject[] = [stopped, running]) => {
  const onLaunch = vi.fn();
  const onRecall = vi.fn();
  const onOpenDetail = vi.fn();
  const onOpenLogs = vi.fn();
  const view = render(<GalaxyHome projects={projects} onLaunch={onLaunch} onRecall={onRecall}
    onOpenDetail={onOpenDetail} onOpenLogs={onOpenLogs} />);
  return { view, onLaunch, onRecall, onOpenDetail, onOpenLogs };
};

/** Select a star the way a reader does: search, then Enter flies to the hit. */
const select = (name: string) => {
  const input = screen.getByTestId("galaxy-search") as HTMLInputElement;
  fireEvent.change(input, { target: { value: name } });
  fireEvent.keyDown(input, { key: "Enter" });
};

describe("the galaxy home HUD", () => {
  it("counts the home port, the orbit and the launches", () => {
    setup();
    expect(screen.getByTestId("galaxy-home-count").textContent).toBe("1");
    expect(screen.getByTestId("galaxy-orbit-count").textContent).toBe("1");
    expect(screen.getByTestId("galaxy-total-count").textContent).toBe("10");
  });

  it("renders an empty chart with zero counts", () => {
    setup([]);
    expect(screen.getByTestId("galaxy-home-count").textContent).toBe("0");
    expect(screen.getByTestId("galaxy-orbit-count").textContent).toBe("0");
    expect(screen.getByTestId("galaxy-total-count").textContent).toBe("0");
    expect(screen.getByTestId("galaxy-no-projects")).not.toBeNull();
  });

  it("marks the live badge only while something is in orbit", () => {
    const { view } = setup([stopped]);
    expect(document.querySelector(".studio-galaxy-live")).toBeNull();
    view.rerender(<GalaxyHome projects={[stopped, running]} onLaunch={() => {}} onRecall={() => {}}
      onOpenDetail={() => {}} onOpenLogs={() => {}} />);
    expect(document.querySelector(".studio-galaxy-live")).not.toBeNull();
  });
});

describe("the search", () => {
  it("filters by name, group, type or port and reports the hit count", () => {
    setup();
    const input = screen.getByTestId("galaxy-search") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "beta" } });
    expect(screen.getByTestId("galaxy-search-count").textContent).toBe("1 / 2");
    fireEvent.change(input, { target: { value: "9090" } });
    expect(screen.getByTestId("galaxy-search-count").textContent).toBe("1 / 2");
    fireEvent.change(input, { target: { value: "nothing" } });
    expect(screen.getByTestId("galaxy-search-count").textContent).toBe("0 / 2");
    expect(screen.getByTestId("galaxy-empty")).not.toBeNull();
  });

  it("flies to the first hit on Enter and clears on Escape", () => {
    setup();
    const input = screen.getByTestId("galaxy-search") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "alpha" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("galaxy-selection").textContent).toContain("alpha");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
    expect(screen.queryByTestId("galaxy-search-count")).toBeNull();
  });
});

describe("the selected star's actions", () => {
  it("launches a home-port project", () => {
    const { onLaunch, onRecall } = setup([stopped]);
    select("alpha");
    fireEvent.click(screen.getByTestId("galaxy-launch"));
    expect(onLaunch).toHaveBeenCalledWith("alpha");
    expect(onRecall).not.toHaveBeenCalled();
    expect(screen.getByTestId("galaxy-flight").textContent).toContain("alpha");
  });

  it("recalls an in-orbit project", () => {
    const { onLaunch, onRecall } = setup([running]);
    select("beta");
    fireEvent.click(screen.getByTestId("galaxy-recall"));
    expect(onRecall).toHaveBeenCalledWith("beta");
    expect(onLaunch).not.toHaveBeenCalled();
  });

  it("opens the detail and the log overlay", () => {
    const { onOpenDetail, onOpenLogs } = setup([running]);
    select("beta");
    fireEvent.click(screen.getByTestId("galaxy-detail"));
    fireEvent.click(screen.getByTestId("galaxy-logs"));
    expect(onOpenDetail).toHaveBeenCalledWith("beta");
    expect(onOpenLogs).toHaveBeenCalledWith("beta");
  });
});
