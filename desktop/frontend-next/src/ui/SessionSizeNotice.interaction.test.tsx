// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { SessionSizeNotice, sessionCost, sessionReadings } from "./SessionSizeNotice";
import type { ContextBreakdown, SessionUsage } from "../port/port";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

// A session with no cache paid for everything it sent; the cacheHit argument
// says how much of it the provider already held.
const usage = (promptTokens: number, cacheHit = 0, cacheMiss = promptTokens): SessionUsage => ({
  requests: 10, promptTokens, completionTokens: 100, cacheHit, cacheMiss, workMs: 0, sources: [],
});

/** The same figures, split by source the way a live kernel sends them: the
 *  conversation's own share, and everything else a sub-agent spent. */
const split = (mine: { prompt: number; hit?: number; miss?: number }, others = 0): SessionUsage => {
  const hit = mine.hit ?? 0;
  const miss = mine.miss ?? mine.prompt;
  const sources = [
    { source: "executor", requests: 10, promptTokens: mine.prompt, completionTokens: 100, cacheHit: hit, cacheMiss: miss, cost: {} as never },
  ];
  if (others > 0) {
    sources.push({ source: "subagent", requests: 40, promptTokens: others, completionTokens: 0, cacheHit: 0, cacheMiss: others, cost: {} as never });
  }
  return {
    requests: 10, promptTokens: mine.prompt + others, completionTokens: 100,
    cacheHit: hit, cacheMiss: miss + others, workMs: 0, sources,
  };
};

const ctx = (window: number, used = 1000): ContextBreakdown => ({
  used, window, system: 100, tools: 100, user: 100, reply: 100, output: 100,
  compact_at: window * 0.8, boundary: "", capacity_at: window,
});

describe("how much history a session has made the model read", () => {
  it("counts the readings the ledger and the window make together", () => {
    expect(sessionReadings(usage(800_000), ctx(200_000))).toBe(4);
    expect(sessionReadings(usage(200_000), ctx(200_000))).toBe(1);
    // A window nobody declared, or a session that has read nothing, says
    // nothing: the ratio needs both.
    expect(sessionReadings(usage(800_000), ctx(0))).toBe(0);
    expect(sessionReadings(undefined, ctx(200_000))).toBe(0);
  });
});

describe("what a session read against what it cost", () => {
  it("separates the history it sent from the history it paid for", () => {
    // Fifty-one windows sent; the provider already held fifty of them.
    const cost = sessionCost(usage(51 * 200_000, 50 * 200_000, 200_000), ctx(200_000));
    expect(Math.round(cost.nominal)).toBe(51);
    expect(Math.round(cost.billed)).toBe(1);
    expect(Math.round(cost.cachedShare * 100)).toBe(98);
  });

  it("says nothing about a session that read nothing", () => {
    const cost = sessionCost(undefined, ctx(200_000));
    expect(cost.nominal).toBe(0);
    expect(cost.billed).toBe(0);
  });

  // A sub-agent's prompt is work done on the parent's behalf. Counting it
  // against the parent's window says a small conversation had sent many
  // windows of history, which is what one reported case did: 54k tokens of
  // its own, six sub-agents, and a bar claiming five readings.
  it("counts only the conversation's own readings, not its sub-agents'", () => {
    const mine = split({ prompt: 54_000 }, 1_000_000);
    expect(sessionReadings(mine, ctx(200_000))).toBeCloseTo(0.27, 2);
    const cost = sessionCost(mine, ctx(200_000));
    expect(cost.nominal).toBeCloseTo(0.27, 2);
    // What the sub-agents spent is reported, not hidden — and not added in.
    expect(cost.elsewhere).toBeCloseTo(5, 1);
  });

  it("falls back to the totals when the kernel sends no source split", () => {
    // Older kernels: the totals are all there is, and they are the answer.
    const cost = sessionCost(usage(800_000), ctx(200_000));
    expect(cost.nominal).toBe(4);
    expect(cost.elsewhere).toBe(0);
  });
});

describe("the notice that a conversation has grown long", () => {
  it("says nothing while the session still fits in a few readings", () => {
    const { container } = render(<SessionSizeNotice usage={usage(200_000)} ctx={ctx(200_000)} path="/s/1" />);
    expect(container.textContent).toBe("");
  });

  it("says what the session has cost, once", async () => {
    render(<SessionSizeNotice usage={usage(800_000)} ctx={ctx(200_000)} path="/s/1" />);
    const bar = screen.getByRole("status");
    expect(bar.textContent).toContain("这个会话已经很长了");
    expect(bar.textContent).toContain("4");
    await userEvent.click(screen.getByRole("button", { name: "知道了" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("reports the billed count, not the nominal one, when the cache carried the session", () => {
    render(<SessionSizeNotice usage={usage(51 * 200_000, 50 * 200_000, 200_000)} ctx={ctx(200_000)} path="/s/2" />);
    const bar = screen.getByRole("status");
    expect(bar.textContent).toContain("51");
    expect(bar.textContent).toContain("实际计费约 1 遍");
    // The nominal count alone would have said fifty-one windows were paid for.
    expect(bar.textContent).not.toContain("实际计费约 51 遍");
  });

  it("warns about a session that is nearly full even when it read little", () => {
    const { container } = render(<SessionSizeNotice usage={usage(200_000)} ctx={ctx(200_000, 180_000)} path="/s/3" />);
    expect(container.textContent).toContain("这个会话已经很长了");
  });

  it("clears itself after ten seconds and remembers it was seen", () => {
    vi.useFakeTimers();
    render(<SessionSizeNotice usage={usage(800_000)} ctx={ctx(200_000)} path="/s/auto" />);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(document.querySelector(".dismiss-progress")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(screen.queryByRole("status")).toBeNull();
    expect(localStorage.getItem("reasonix:session-size-seen")).toBe("/s/auto");
    vi.useRealTimers();
  });

  it("does not say it again for the same conversation", () => {
    const { container } = render(<SessionSizeNotice usage={usage(800_000)} ctx={ctx(200_000)} path="/s/1" />);
    expect(container.textContent).not.toBe("");
    localStorage.setItem("reasonix:session-size-seen", "/s/1");
    const { container: again } = render(<SessionSizeNotice usage={usage(800_000)} ctx={ctx(200_000)} path="/s/1" />);
    expect(again.textContent).toBe("");
  });
});
