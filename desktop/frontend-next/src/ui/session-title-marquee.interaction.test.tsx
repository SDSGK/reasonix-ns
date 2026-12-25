// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { Sidebar } from "./Sidebar";
import { MockHub } from "../port/mock_hub";
import { NO_PAGING } from "./treewindow";

const ROOT = "/work/alpha";
const LONG_TITLE = "A very long conversation title that cannot fit inside the sidebar row";
const SHORT_TITLE = "Short";
const PATH = "/work/alpha/long.jsonl";

let frames = new Map<number, FrameRequestCallback>();
let nextFrame = 1;

function step(now: number) {
  const due = [...frames.values()];
  frames.clear();
  for (const cb of due) cb(now);
}

function mockTextWidth(wide: number, visible: number) {
  for (const el of document.querySelectorAll<HTMLElement>(".sesstitle-copy")) {
    Object.defineProperty(el, "scrollWidth", { configurable: true, get: () => wide });
    Object.defineProperty(el, "clientWidth", { configurable: true, get: () => visible });
  }
}

function draw(title = LONG_TITLE, onOpen = vi.fn(async () => {}), onRename = vi.fn()) {
  const noop = vi.fn();
  const view = render(<Sidebar hub={new MockHub()} collapsed={false} navShown treeRead
    tree={[{ root: ROOT, name: "alpha", remembered: true,
      sessions: [{ path: PATH, name: "long", title }] }]}
    runtimes={[]} runs={{}} active="" activeWorkspace={undefined} liveIds={() => []}
    pinned={new Set()} onPin={noop}
    remotes={null} remoteTrees={{}} reloadRemotes={async () => {}} reloadRemoteTrees={async () => {}} readRemoteTree={async () => {}}
    reloadTree={async () => {}} paging={NO_PAGING} adder={{ busy: false, add: noop, addPath: noop } as never}
    onOpen={onOpen} onOpenRemote={async () => {}} onFocusPane={noop} onClosePanes={async () => {}}
    onPause={noop} onArchive={async () => {}} onRename={onRename} onCollapse={noop}
    wallet="" onSettings={noop} onFiles={noop} onView={noop}
    onFeedback={noop} feedbackUnread={0} onFind={noop} onError={noop} />);
  return { view, onOpen, onRename };
}

const titleBox = () => document.querySelector<HTMLElement>(".sesstitle[data-marquee]")!;
const sessionRow = () => titleBox().closest<HTMLElement>(".sessrow")!;
const shift = () => Number.parseFloat(titleBox().querySelector<HTMLElement>(".sesstitle-track")!.style.getPropertyValue("--sesstitle-shift"));

beforeEach(() => {
  localStorage.clear();
  frames = new Map();
  nextFrame = 1;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { const id = nextFrame++; frames.set(id, cb); return id; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  delete document.documentElement.dataset.effects;
});

it("scrolls an overflowing session title linearly on hover and resets on leave", async () => {
  draw();
  mockTextWidth(620, 180);
  expect(titleBox().getAttribute("data-marquee")).toBe("ready");
  expect(titleBox().title).toBe(LONG_TITLE);
  expect(titleBox().querySelectorAll(".sesstitle-copy").length).toBe(1);

  await userEvent.hover(titleBox());
  expect(titleBox().getAttribute("data-marquee")).toBe("running");
  const copies = titleBox().querySelectorAll(".sesstitle-copy");
  expect(copies.length).toBe(2);
  expect(copies[1].getAttribute("aria-hidden")).toBe("true");

  step(1000); // first frame establishes the clock
  step(1100); // 0.1s * 32px/s = 3.2px
  expect(shift()).toBeCloseTo(-3.2, 2);
  step(1200);
  expect(shift()).toBeCloseTo(-6.4, 2);
  expect(frames.size).toBe(1); // one continuous loop, never two

  await userEvent.unhover(titleBox());
  expect(titleBox().getAttribute("data-marquee")).toBe("ready");
  expect(titleBox().querySelectorAll(".sesstitle-copy").length).toBe(1);
  expect(titleBox().querySelector<HTMLElement>(".sesstitle-track")!.style.getPropertyValue("--sesstitle-shift")).toBe("");
  expect(frames.size).toBe(0);
});

it("loops back seamlessly once the title and gap have passed", async () => {
  draw();
  mockTextWidth(620, 180);
  await userEvent.hover(titleBox());
  step(1000);
  let now = 1000;
  const seen: number[] = [];
  for (let i = 0; i < 215; i++) {
    now += 100;
    step(now);
    seen.push(shift());
  }
  // Cycle = 620 + 28 = 648px at 32px/s (~20.25s); after 21.5s it has wrapped.
  expect(Math.min(...seen)).toBeGreaterThanOrEqual(-648);
  expect(seen[seen.length - 1]).toBeGreaterThan(seen[Math.floor(seen.length / 2)]);
  expect(frames.size).toBe(1);
});

it("leaves a short title static and never starts a frame loop", async () => {
  draw(SHORT_TITLE);
  mockTextWidth(80, 180);
  await userEvent.hover(titleBox());
  expect(titleBox().getAttribute("data-marquee")).toBe("ready");
  expect(titleBox().querySelectorAll(".sesstitle-copy").length).toBe(1);
  expect(frames.size).toBe(0);
  expect(titleBox().title).toBe(SHORT_TITLE);
});

it("scrolls on keyboard focus and resets when focus leaves the row", () => {
  draw();
  mockTextWidth(620, 180);
  const row = sessionRow();
  fireEvent.focusIn(row);
  expect(titleBox().getAttribute("data-marquee")).toBe("running");
  step(1000);
  step(1100);
  expect(shift()).toBeCloseTo(-3.2, 2);
  fireEvent.focusOut(row, { relatedTarget: document.body });
  expect(titleBox().getAttribute("data-marquee")).toBe("ready");
  expect(frames.size).toBe(0);
});

it("stays static under prefers-reduced-motion or data-effects=reduced", async () => {
  const matchMedia = vi.spyOn(window, "matchMedia").mockImplementation((query: string) =>
    ({ matches: query.includes("prefers-reduced-motion"), media: query, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }) as MediaQueryList);
  draw();
  mockTextWidth(620, 180);
  await userEvent.hover(titleBox());
  expect(titleBox().getAttribute("data-marquee")).toBe("ready");
  expect(titleBox().title).toBe(LONG_TITLE);
  expect(frames.size).toBe(0);

  matchMedia.mockRestore();
  await userEvent.unhover(titleBox());
  document.documentElement.dataset.effects = "reduced";
  await userEvent.hover(titleBox());
  expect(titleBox().getAttribute("data-marquee")).toBe("ready");
  expect(frames.size).toBe(0);
});

it("keeps click to open and double-click rename intact while scrolling", async () => {
  const { onOpen, onRename } = draw();
  mockTextWidth(620, 180);
  await userEvent.hover(titleBox());
  expect(titleBox().getAttribute("data-marquee")).toBe("running");

  const row = sessionRow();
  await userEvent.click(row);
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ root: ROOT, sessionPath: PATH })));

  await userEvent.dblClick(titleBox());
  expect(screen.getByRole("textbox", { name: "重命名该会话" })).toBeTruthy();
  expect(onRename).not.toHaveBeenCalled();
});

it("keeps the row context menu and project drag wiring intact while scrolling", async () => {
  draw();
  mockTextWidth(620, 180);
  await userEvent.hover(titleBox());
  expect(titleBox().getAttribute("data-marquee")).toBe("running");

  // The project node keeps its drag attributes while a title is scrolling.
  const projectNode = screen.getByRole("treeitem", { name: /alpha/ });
  expect(projectNode.getAttribute("data-action-dragstart")).toBe("workspace.reorder");

  // Right-click opens the row menu without being swallowed by hover handlers.
  fireEvent.contextMenu(sessionRow(), { clientX: 40, clientY: 40 });
  expect(await screen.findByRole("menu")).toBeTruthy();
});
