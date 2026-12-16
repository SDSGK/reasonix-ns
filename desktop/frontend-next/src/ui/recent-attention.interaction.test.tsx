// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { RecentSessionList } from "./RecentSessionList";
import { attentionOf } from "./useRecentSessions";
import { MockHub } from "../port/mock_hub";
import type { TreeWindow } from "../port/hub";

afterEach(() => { cleanup(); });

const recent = (rows: object[]) => [{
  root: "/p", name: "proj", recentOffset: 0, remaining: 0, sessions: rows,
}];

function setup(sessions: object[], runs: Record<string, { run: string; live: boolean }> = {}) {
  const hub = new MockHub();
  const asked: (TreeWindow | undefined)[] = [];
  hub.tree = async (window) => { asked.push(window); return recent(sessions) as never; };
  render(<RecentSessionList hub={hub} hosts={[]} runs={runs} onPick={async () => {}} />);
  return { asked };
}

it("ranks a live running session above a live needs-you and settles everything else", () => {
  const sessions = [
    { path: "/settled", name: "settled", title: "Settled", lastActiveAt: 9000, outcome: "completed" },
    { path: "/failed", name: "failed", title: "Failed", lastActiveAt: 8000, outcome: "failed" },
    { path: "/awaiting", name: "awaiting", title: "Awaiting", lastActiveAt: 7000, outcome: "awaiting" },
    { path: "/running", name: "running", title: "Running", lastActiveAt: 1000, runtimeId: "rt-run" },
    { path: "/halt", name: "halt", title: "Halt", lastActiveAt: 500, runtimeId: "rt-halt" },
  ];
  const runs = {
    "rt-run": { run: "running", live: true },
    "rt-halt": { run: "halt", live: true },
  };
  const { asked } = setup(sessions, runs);
  expect(attentionOf(sessions[3] as never, runs)).toBe("running");
  expect(attentionOf(sessions[4] as never, runs)).toBe("awaiting");
  // A stored outcome is history, not current state: none of these is open.
  expect(attentionOf(sessions[2] as never, runs)).toBe("settled");
  expect(attentionOf(sessions[1] as never, runs)).toBe("settled");
  expect(attentionOf(sessions[0] as never, runs)).toBe("settled");
  void asked;
});

// Only a session open right now has a current state. An outcome left in the
// record by a turn that ended long ago must not keep a row glowing, and a
// stopped turn is history the person already knows about.
it("does not keep an old awaiting, failed or stopped outcome glowing", () => {
  for (const outcome of ["awaiting", "failed", "stopped", "completed", null]) {
    expect(attentionOf({ path: "/x", name: "x", title: "X", outcome } as never, {})).toBe("settled");
  }
});

it("counts only live states and leaves settled history uncoloured", async () => {
  const sessions = [
    { path: "/running", name: "running", title: "Running one", lastActiveAt: 500, runtimeId: "rt-run" },
    { path: "/halt", name: "halt", title: "Halt one", lastActiveAt: 450, runtimeId: "rt-halt" },
    { path: "/old-await", name: "old-await", title: "Old awaiting one", lastActiveAt: 400, outcome: "awaiting" },
    { path: "/old-fail", name: "old-fail", title: "Old failed one", lastActiveAt: 300, outcome: "failed" },
    { path: "/done", name: "done", title: "Done one", lastActiveAt: 200, outcome: "completed" },
  ];
  const runs = {
    "rt-run": { run: "running", live: true },
    "rt-halt": { run: "halt", live: true },
  };
  setup(sessions, runs);

  const counts = await screen.findByLabelText("需要注意的会话");
  expect(counts.textContent).toContain("1 个执行中");
  expect(counts.textContent).toContain("1 个等你确认");
  expect(counts.textContent).not.toContain("失败");

  const rows = screen.getAllByRole("button", { name: /· proj$/ });
  expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
    "Running one · proj", "Halt one · proj", "Old awaiting one · proj", "Old failed one · proj", "Done one · proj",
  ]);
  expect(rows[0].getAttribute("data-run")).toBe("running");
  expect(rows[1].getAttribute("data-outcome")).toBe("awaiting");
  // History: no status colour, no glow, no counts.
  for (const row of rows.slice(2)) expect(row.getAttribute("data-outcome")).toBeNull();
});

it("bounds the first read to a week and widens it only when history is requested", async () => {
  const sessions = [{ path: "/old", name: "old", title: "Old one", lastActiveAt: Date.now() - 30 * 86400000 }];
  const { asked } = setup(sessions);
  await screen.findByRole("button", { name: "Old one · proj" });

  const first = asked[0]!;
  expect(first.order).toBe("recent");
  expect(first.limit).toBe(0);
  expect(first.since).toBeGreaterThan(0);

  await userEvent.click(screen.getByRole("button", { name: "加载历史对话信息" }));
  await waitFor(() => expect(asked.length).toBeGreaterThan(1));
  expect(asked.at(-1)!.since).toBe(0);
  expect(screen.queryByRole("button", { name: "加载历史对话信息" })).toBeNull();
});

it("does not offer history loading while the list is empty", async () => {
  const hub = new MockHub();
  hub.tree = async () => recent([]) as never;
  render(<RecentSessionList hub={hub} hosts={[]} onPick={async () => {}} />);
  await screen.findByText("没有匹配的会话");
  expect(screen.queryByRole("button", { name: "加载历史对话信息" })).toBeNull();
});
