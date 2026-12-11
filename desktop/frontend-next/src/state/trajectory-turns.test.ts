import { describe, expect, it } from "vitest";
import type { WireEvent } from "../port/wire";
import { initialTraj, reduceTraj, type TrajRow } from "./trajectory";
import { bucketOf, groupByTurn } from "./trajectory-turns";

const run = (evs: WireEvent[]) => evs.reduce((s, e) => reduceTraj(s, e), initialTraj);
const row = (over: Partial<TrajRow>): TrajRow => ({
  seq: 1, at: 0, kind: "event", payload: [], subs: [], ...over,
});

describe("groupByTurn", () => {
  it("cuts one flat trajectory at user-turn boundaries and keeps the question verbatim", () => {
    const groups = groupByTurn([
      row({ seq: 2, turn: 2, at: 10, dur: 3, kind: "tool", tool: "bash", payload: [{ t: "tool bash" }] }),
      row({ seq: 1, turn: 1, at: 0, kind: "turn_started", userText: "修复登录页的按钮样式", payload: [{ t: "run begin · 修复登录页的按钮样式" }] }),
      row({ seq: 3, turn: 1, at: 1, dur: 4, kind: "model_round", payload: [{ t: "model_round" }] }),
      row({ seq: 4, turn: 2, at: 11, dur: 1, kind: "protocol_recovery", payload: [{ t: "retry 1/2" }] }),
    ]);

    expect(groups.map((g) => g.turn)).toEqual([1, 2]);
    expect(groups[0].question).toBe("修复登录页的按钮样式");
    expect(groups[0].rows.map((r) => r.seq)).toEqual([1, 3]);
    expect(groups[0].startedAt).toBe(0);
    expect(groups[0].endedAt).toBe(5);
    expect(groups[1].question).toBe("");
  });

  it("splits the four duration buckets inside a turn without counting overlap twice", () => {
    const groups = groupByTurn([
      row({ seq: 1, turn: 1, at: 0, dur: 2, kind: "model_round", payload: [{ t: "model_round" }] }),
      row({ seq: 2, turn: 1, at: 1, dur: 3, kind: "tool", tool: "bash", payload: [{ t: "tool" }] }),
      row({ seq: 3, turn: 1, at: 2, dur: 1, kind: "protocol_recovery", payload: [{ t: "retry 1/2" }] }),
      row({ seq: 4, turn: 1, at: 3, dur: 2, kind: "outcome_progress", payload: [{ t: "compaction" }] }),
      row({ seq: 5, turn: 1, at: 4, kind: "checkpoint", payload: [{ t: "no duration" }] }),
    ]);
    expect(groups[0].durations).toEqual({ model: 2, tool: 3, recovery: 1, system: 2 });
    expect(bucketOf(groups[0].rows[2])).toBe("recovery");
  });

  it("puts rows with no turn stamp in turn 0 rather than losing them", () => {
    expect(groupByTurn([row({ seq: 1, payload: [{ t: "early" }] })]).map((g) => g.turn)).toEqual([0]);
  });
});

describe("trajectory keeps the facts the analysis view needs", () => {
  it("stamps every frame with the authored turn, including frames that arrive after it", () => {
    const s = run([
      { kind: "turn_started", text: "把这段指令复制出来", authoredTurn: 3, msgIndex: 7 } as WireEvent,
      { kind: "stream_attempt", streamAttempt: { id: "a1", action: "begin" } } as WireEvent,
      { kind: "stream_attempt", streamAttempt: { id: "a1", action: "commit" } } as WireEvent,
      { kind: "turn_done" } as WireEvent,
    ]);
    expect(s.rows.map((r) => r.turn)).toEqual([3, 3, 3]);
    expect(s.rows[0].userText).toBe("把这段指令复制出来");
    expect(s.rows[0].payload.map((p) => ("b" in p ? p.b : "t" in p ? p.t : p.n)).join("")).toContain("把这段指令复制出来");
  });

  it("moves the client-minted user row onto the turn the kernel later names", () => {
    let s = initialTraj;
    s = reduceTraj(s, { kind: "__user", text: "同一条指令" });
    s = reduceTraj(s, { kind: "turn_started", text: "同一条指令", authoredTurn: 4 } as WireEvent);
    expect(s.rows.map((r) => r.turn)).toEqual([4, 4]);
    expect(groupByTurn(s.rows).map((g) => g.turn)).toEqual([4]);
  });

  it("falls back to msgIndex and then to the last turn seen", () => {
    const s = run([
      { kind: "turn_started", text: "one", msgIndex: 5 } as WireEvent,
      { kind: "notice", text: "late", level: "info" } as WireEvent,
    ]);
    expect(s.rows.map((r) => r.turn)).toEqual([5, 5]);
  });

  it("keeps a tool's instruction, answer and kernel-measured bounds", () => {
    const s = run([
      { kind: "tool_dispatch", tool: { id: "t1", name: "bash", args: '{"command":"ls"}', startedAt: 1000, readOnly: false } } as WireEvent,
      {
        kind: "tool_result",
        tool: { id: "t1", name: "bash", args: '{"command":"ls"}', output: "a.txt\n", startedAt: 1000, endedAt: 1250, durationMs: 250, readOnly: false },
      } as WireEvent,
    ]);
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0].toolArgs).toBe('{"command":"ls"}');
    expect(s.rows[0].toolOutput).toBe("a.txt\n");
    expect(s.rows[0].startedAt).toBe(1000);
    expect(s.rows[0].endedAt).toBe(1250);
    expect(s.rows[0].dur).toBeCloseTo(0.25, 3);
  });

  it("attaches assistant text and reasoning to the model round it answers", () => {
    const s = run([
      { kind: "turn_started", text: "why", authoredTurn: 1 } as WireEvent,
      { kind: "stream_attempt", streamAttempt: { id: "a1", action: "begin" } } as WireEvent,
      { kind: "message", text: "因为…", reasoning: "先看日志", itemId: "assistant" } as WireEvent,
      { kind: "stream_attempt", streamAttempt: { id: "a1", action: "commit", firstTokenMs: 800 } } as WireEvent,
    ]);
    expect(s.rows).toHaveLength(2);
    expect(s.rows[1].assistantText).toBe("因为…");
    expect(s.rows[1].assistantReasoning).toBe("先看日志");
    expect(s.rows[1].ttft).toBe(0.8);
  });

  it("sums total tokens and keeps the largest single request as the observed peak", () => {
    const usageEvent = (total: number): WireEvent => ({
      kind: "usage",
      usage: {
        promptTokens: 100, completionTokens: 50, totalTokens: total,
        cacheHitTokens: 0, cacheMissTokens: 0, sessionCacheHitTokens: 0, sessionCacheMissTokens: 0,
        attemptId: "a1",
      },
    }) as WireEvent;
    const s = run([
      { kind: "stream_attempt", streamAttempt: { id: "a1", action: "begin" } } as WireEvent,
      { kind: "stream_attempt", streamAttempt: { id: "a1", action: "commit" } } as WireEvent,
      usageEvent(400),
      usageEvent(650),
    ]);
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0].out).toBe(100);
    expect(s.rows[0].totalTokens).toBe(1050);
    expect(s.rows[0].peakTokens).toBe(650);
  });
});
