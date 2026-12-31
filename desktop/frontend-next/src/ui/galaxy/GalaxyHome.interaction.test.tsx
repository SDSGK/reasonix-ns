// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "./../testkit";
import { GalaxyHome } from "./GalaxyHome";
import type { GalaxyProject } from "./types";
import galaxyCss from "./galaxy.css?raw";

const rule = (selector: string) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = galaxyCss.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  expect(m, `missing CSS rule ${selector}`).not.toBeNull();
  return m![1];
};
const root = () => document.querySelector(".studio-galaxy")!;

const project = (id: string, over: Partial<GalaxyProject> = {}): GalaxyProject => ({
  id, source: "console", name: id, group: "demo", dir: "/" + id,
  type: "boot", status: { state: "stopped", listening: false }, usage: { count: 0, score: 0 },
  port: 8080, enabled: true, runnable: true, ...over,
} as GalaxyProject);

const stopped = project("alpha", { usage: { count: 3, score: 2 } });
const running = project("beta", { status: { state: "running", listening: true }, usage: { count: 7, score: 5 }, port: 9090 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
const settleSearch = () => { act(() => { vi.advanceTimersByTime(200); }); };
const openSearch = () => { fireEvent.mouseEnter(root().querySelector(".studio-galaxy-search")!); };
const openDock = () => { fireEvent.mouseEnter(root().querySelector(".studio-galaxy-dock")!); };

const select = (name: string) => {
  openSearch();
  const input = screen.getByTestId("galaxy-search") as HTMLInputElement;
  fireEvent.change(input, { target: { value: name } });
  settleSearch();
  fireEvent.keyDown(input, { key: "Enter" });
};

describe("the galaxy home HUD", () => {
  it("renders an empty chart with no projects", () => {
    setup([]);
    expect(screen.getByTestId("galaxy-no-projects")).not.toBeNull();
  });
});

describe("the collapsed chrome tabs", () => {
  it("keeps the search tab top-centered with a down arrow and the rail tab left-centered with a right arrow", () => {
    setup();
    const searchTab = root().querySelector(".studio-galaxy-search-toggle")!;
    const dockTab = root().querySelector(".studio-galaxy-dock-toggle")!;
    expect(searchTab.querySelector("svg.lucide-chevron-down")).not.toBeNull();
    expect(searchTab.querySelector("svg")).not.toBeNull();
    expect(dockTab.textContent).toContain("›");
    expect(root().classList.contains("dock-open")).toBe(false);
    expect(rule(".studio-galaxy-search")).toMatch(/left:\s*50%/);
    expect(rule(".studio-galaxy-search-toggle")).toMatch(/width:\s*64px/);
    expect(rule(".studio-galaxy-dock-toggle")).toMatch(/top:\s*50%/);
    expect(rule(".studio-galaxy-dock-toggle")).toMatch(/height:\s*68px/);
    openDock();
    expect(root().classList.contains("dock-open")).toBe(true);
    expect(dockTab.textContent).toContain("‹");
    openSearch();
    expect(searchTab.querySelector("svg.lucide-chevron-up")).not.toBeNull();
    expect(searchTab.querySelector("svg.lucide-chevron-down")).toBeNull();
  });
});

describe("the centered artistic wordmark", () => {
  it("leaves the wordmark to the navigation bar and keeps the search clear of the rail", () => {
    const { view } = setup();
    const topHud = view.container.querySelector(".studio-galaxy-hud-top")!;

    expect(screen.queryByTestId("galaxy-brand")).toBeNull();
    expect(topHud.contains(screen.getByTestId("galaxy-search"))).toBe(true);
    expect(topHud.querySelector(".studio-galaxy-actions")).not.toBeNull();
    expect(rule(".studio-galaxy-hud-top")).toMatch(/top:\s*0/);

    expect(root().querySelector(".studio-galaxy-search-toggle")).not.toBeNull();
    expect(galaxyCss).toContain("@media (prefers-reduced-motion: reduce)");
    // The navigation bar and its centered wordmark live in GalaxyView.
    expect(galaxyCss).not.toContain(".studio-galaxy-view-bar");
    openDock();
    const toggle = document.querySelector(".studio-galaxy-dock-head button") as HTMLButtonElement;
    fireEvent.click(toggle);
    expect(document.querySelector(".studio-galaxy-dock-toggle")).not.toBeNull();
    expect(root().classList.contains("dock-open")).toBe(false);
    openSearch();
    const input = screen.getByTestId("galaxy-search") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "beta" } });
    settleSearch();
    expect(screen.getByTestId("galaxy-search-count").textContent).toBe("1 / 2");
  });

  it("renders the wordmark with local mono display font, gold-blue gradient and glow", () => {
    const nameRule = rule(".studio-galaxy-name");
    expect(nameRule).toMatch(/font-family:\s*var\(--mono\)/);
    expect(nameRule).toMatch(/background-clip:\s*text/);
    expect(nameRule).toMatch(/letter-spacing:\s*\.24em/);
    expect(nameRule).toMatch(/galaxy-logo-shimmer/);
    expect(nameRule).toMatch(/galaxy-logo-bloom/);
    expect(nameRule).toMatch(/#f7dca3/);
    expect(nameRule).toMatch(/#9cc8ff/);
    expect(galaxyCss).toMatch(/@keyframes galaxy-logo-shimmer/);
    expect(galaxyCss).toMatch(/@keyframes galaxy-logo-arrive/);
    expect(galaxyCss).toMatch(/@keyframes galaxy-logo-bloom/);
    expect(galaxyCss).not.toMatch(/@import|fonts\.googleapis/);
  });
});

describe("the search", () => {
  it("filters by name, group, type or port and reports the hit count", () => {
    setup();
    openSearch();
    const input = screen.getByTestId("galaxy-search") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "beta" } }); settleSearch();
    expect(screen.getByTestId("galaxy-search-count").textContent).toBe("1 / 2");
    fireEvent.change(input, { target: { value: "9090" } }); settleSearch();
    expect(screen.getByTestId("galaxy-search-count").textContent).toBe("1 / 2");
    fireEvent.change(input, { target: { value: "nothing" } }); settleSearch();
    expect(screen.getByTestId("galaxy-search-count").textContent).toBe("0 / 2");
    expect(screen.getByTestId("galaxy-empty")).not.toBeNull();
  });

  it("flies to the first hit on Enter and clears on Escape", () => {
    setup();
    const input = screen.getByTestId("galaxy-search") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "alpha" } });
    settleSearch();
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
    expect(screen.queryByTestId("galaxy-flight")).toBeNull();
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

  it("offers a connection button that copies host:port", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    setup([running]); // port 9090
    select("beta");
    const conn = screen.getByTestId("galaxy-connect");
    expect(conn.textContent).toContain("localhost:9090");
    fireEvent.click(conn);
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith("localhost:9090");
  });

  it("prefers the live URL host:port and hides the button without a port", () => {
    const withUrl = project("gamma", { url: "http://127.0.0.1:2233/", port: 8080, status: { state: "running", listening: true } });
    setup([withUrl]);
    select("gamma");
    expect(screen.getByTestId("galaxy-connect").textContent).toContain("localhost:2233");
  });

  it("hides the connection button when there is no port or url", () => {
    setup([project("nop", { port: null, url: undefined })]);
    select("nop");
    expect(screen.queryByTestId("galaxy-connect")).toBeNull();
  });

  it("shows the connection only once the star is running, not while starting", () => {
    const starting = project("warming", { status: { state: "starting", listening: false }, port: 3333 });
    setup([starting]);
    select("warming");
    expect(screen.queryByTestId("galaxy-connect")).toBeNull();
  });

  it("follows the star when launched from the quick bar", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ setTransform: () => {} } as unknown as CanvasRenderingContext2D);
    const { onLaunch } = setup([stopped]);
    openDock();
    const button = document.querySelector(".studio-galaxy-dock-quick button") as HTMLButtonElement;
    expect(button).not.toBeNull();
    fireEvent.click(button);
    expect(onLaunch).toHaveBeenCalledWith("alpha");
    expect(screen.getByTestId("galaxy-canvas").getAttribute("data-follow")).toBe("alpha");
  });
});
