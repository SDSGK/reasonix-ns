// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "./testkit";
import treerowsCss from "../styles/treerows.css?raw";
import { RecentSessionList } from "./RecentSessionList";
import { resetProjectAlias, setProjectAlias } from "./projectAlias";
import { MockHub } from "../port/mock_hub";
import type { TreeWindow } from "../port/hub";

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetProjectAlias("/p");
});

const recent = (rows: object[]) => [{
  root: "/p", name: "folder-name", recentOffset: 0, remaining: 0, sessions: rows,
}] as never;

it("shows the load-older control as dots that spell out the label on hover", async () => {
  const hub = new MockHub();
  hub.tree = async () => recent([{ path: "/a", name: "a", title: "Chat", lastActiveAt: 9000 }]);
  render(<RecentSessionList hub={hub} hosts={[]} onPick={async () => {}} />);
  const btn = await screen.findByRole("button", { name: "加载更多" });
  expect(btn.querySelector(".recent-load-dots")!.textContent).toBe("....");
  expect(btn.querySelector(".recent-load-label")!.textContent).toBe("加载更多");
  // Hover (or keyboard focus) swaps dots for the spelled-out label; the label
  // is hidden by default and shown on :hover / :focus-visible in the stylesheet.
  expect(treerowsCss).toContain(".recent-load-label { display: none; }");
  expect(treerowsCss).toContain(".recent-load-more:hover .recent-load-label");
  expect(treerowsCss).toContain(".recent-load-more:focus-visible .recent-load-label");
});

it("separates later day groups with extra space and a hairline, but not the first", () => {
  // A group that follows a session row is a later day ("更早"); it must read
  // as a distinct block. The first group has no preceding row, so stays tight.
  expect(treerowsCss).toContain(".recent-session + .recent-group");
  const rule = treerowsCss.slice(treerowsCss.indexOf(".recent-session + .recent-group"));
  expect(rule).toContain("margin-top:");
  expect(rule).toContain("border-top:");
});

it("names a row with the project alias first, the folder second, and the full path on hover", async () => {
  setProjectAlias("/p", "我的项目");
  const hub = new MockHub();
  hub.tree = async () => recent([{ path: "/a", name: "a", title: "Chat", lastActiveAt: 9000 }]);
  render(<RecentSessionList hub={hub} hosts={[]} onPick={async () => {}} />);
  const row = await screen.findByRole("button", { name: "Chat · 我的项目" });
  // The custom name leads; the disk folder follows as a secondary hint.
  const small = row.querySelector("small")!;
  expect(small.textContent).toBe("我的项目 · folder-name");
  // The concrete directory and session file live in the hover title only.
  expect(row.getAttribute("title")).toBe("/p\n/a");
});

it("falls back to the folder name when no alias is set, without repeating it", async () => {
  const hub = new MockHub();
  hub.tree = async () => recent([{ path: "/a", name: "a", title: "Chat", lastActiveAt: 9000 }]);
  render(<RecentSessionList hub={hub} hosts={[]} onPick={async () => {}} />);
  const row = await screen.findByRole("button", { name: "Chat · folder-name" });
  expect(row.querySelector("small")!.textContent).toBe("folder-name");
});

it("refreshes a tree change in place without showing the loading flash", async () => {
  const hub = new MockHub();
  const listeners: (() => void)[] = [];
  vi.spyOn(hub, "onTreeChanged").mockImplementation((fn) => {
    listeners.push(fn);
    return () => {};
  });
  let call = 0;
  let resolveSecond!: (rows: unknown) => void;
  const asked: (TreeWindow | undefined)[] = [];
  hub.tree = async (window) => {
    asked.push(window);
    call++;
    if (call === 1) return recent([{ path: "/a", name: "a", title: "First", lastActiveAt: 9000 }]);
    return new Promise((r) => { resolveSecond = r; }) as never;
  };

  render(<RecentSessionList hub={hub} hosts={[]} onPick={async () => {}} />);
  await screen.findByRole("button", { name: "First · folder-name" });

  // A tree change re-reads, but the rows must stay on screen while it does —
  // no spinner replacing the whole list, no flash.
  act(() => { listeners.forEach((fn) => fn()); });
  await waitFor(() => expect(call).toBe(2));
  expect(screen.getByRole("button", { name: "First · folder-name" })).toBeTruthy();
  expect(document.querySelector(".recent-loading")).toBeNull();

  // Once the new tree arrives, only the changed conversation updates.
  await act(async () => {
    resolveSecond(recent([{ path: "/a", name: "a", title: "First edited", lastActiveAt: 9000 }]));
  });
  await screen.findByRole("button", { name: "First edited · folder-name" });
  expect(document.querySelector(".recent-loading")).toBeNull();
});
