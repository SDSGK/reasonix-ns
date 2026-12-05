import { describe, expect, it } from "vitest";
import { initialState, reduce, type Item, type SessionEvent } from "./session";
import { railOf } from "../ui/panels/derive";

// One workspace fans every session's events to every window, so a window hears
// the progress of children it never spawned. Only the window that recorded the
// call which spawned a child may fold it; the rest would raise a toast for work
// nobody in that window started.
const prof = { name: "task", count: 1 };
const spawn = (id: string): SessionEvent =>
  ({ kind: "tool_dispatch", tool: { id, name: "spawn_agents", args: "{}", profile: prof } }) as SessionEvent;
const worker = (id: string, parentId: string): SessionEvent =>
  ({ kind: "tool_dispatch", tool: { id, parentId, name: "task" } }) as SessionEvent;
const settled = (id: string): SessionEvent =>
  ({ kind: "tool_result", tool: { id, name: "spawn_agents", output: 'Started background task "task-1"', profile: prof } }) as SessionEvent;
const status = (id: string, phase: string, parentId: string, extra: Record<string, unknown> = {}): SessionEvent =>
  ({ kind: "tool_progress", tool: { id, parentId, name: "reasonix.subagent.status", output: phase, ...extra } }) as SessionEvent;

const after = (evs: SessionEvent[]) => evs.reduce(reduce, initialState);
const live = (s: ReturnType<typeof after>) => railOf(s.items, s.executions, s.subagentPhase).tasks.filter((x) => x.running).length;
const cards = (s: ReturnType<typeof after>) => s.items.filter((i): i is Extract<Item, { t: "tool" }> => i.t === "tool");
const own: SessionEvent[] = [spawn("fl"), worker("fl/w1", "fl"), settled("fl")];

describe("a child's progress in a window that did not spawn it", () => {
  it("is dropped, and leaves the phases and the transcript alone", () => {
    const s = after([status("other/w1", "completed", "other")]);
    expect(s.subagentPhase).toEqual({});
    expect(s.items).toEqual([]);
  });

  it("leaves this window's own delegation exactly as it was", () => {
    const s = after([...own, status("other/w1", "running", "other"), status("other/w1", "completed", "other")]);
    expect(s.subagentPhase).toEqual({});
    expect(live(s)).toBe(0);
    expect(cards(s)).toHaveLength(1);
  });

  it("never lands on a card this window does own", () => {
    const s = after([...own, status("other/w1", "running", "other", { profile: { model: "m/other", effort: "high" } })]);
    expect(s.subagentPhase).toEqual({});
    expect(cards(s)[0].children[0].profile).toBeUndefined();
  });
});

describe("a child's progress in the window that spawned it", () => {
  it("is applied once the spawning call is this window's own", () => {
    const s = after([...own, status("fl/w1", "running", "fl")]);
    expect(s.subagentPhase).toEqual({ "fl/w1": "running" });
    expect(live(s)).toBe(1);
  });

  it("ends the task when the terminal phase arrives", () => {
    const s = after([...own, status("fl/w1", "running", "fl"), status("fl/w1", "completed", "fl")]);
    expect(s.subagentPhase).toEqual({ "fl/w1": "completed" });
    expect(live(s)).toBe(0);
  });

  it("is held until the spawning call is recorded, then applied in order", () => {
    const held = after([status("fl/w1", "running", "fl"), status("fl/w1", "tool", "fl")]);
    expect(held.subagentPhase).toEqual({});
    expect(live(held)).toBe(0);
    const s = after([status("fl/w1", "running", "fl"), status("fl/w1", "tool", "fl"), ...own]);
    expect(s.subagentPhase).toEqual({ "fl/w1": "tool" });
    expect(live(s)).toBe(1);
  });

  it("is not held twice: the frame that follows the call is applied directly", () => {
    const s = after([...own, status("fl/w1", "running", "fl"), status("fl/w1", "completed", "fl"), status("fl/w1", "running", "fl")]);
    expect(s.subagentPhase).toEqual({ "fl/w1": "running" });
    expect(s.subagentHeld).toBeUndefined();
  });

  it("keeps the model the child ran on", () => {
    const s = after([...own, status("fl/w1", "running", "fl", { profile: { model: "m/mine", effort: "high" } })]);
    expect(cards(s)[0].children[0].profile).toMatchObject({ model: "m/mine", effort: "high" });
  });

  it("keeps the hold bounded when the calls never become this window's", () => {
    const noise = Array.from({ length: 64 }, (_, n) => status(`other${n}/0`, "running", `other${n}`));
    const s = after(noise);
    expect(Object.keys(s.subagentHeld ?? {}).length).toBeLessThanOrEqual(32);
    expect(s.subagentPhase).toEqual({});
  });
});

describe("progress that names no spawning call", () => {
  it("is still applied, as it was before any window could tell whose it is", () => {
    const s = after([...own, status("fl/w1", "running", "")]);
    expect(s.subagentPhase).toEqual({ "fl/w1": "running" });
  });
});

describe("a frame that names its owning session", () => {
  it("is read, and still belongs to the window whose call spawned the child", () => {
    const mine = after([...own, status("fl/w1", "running", "fl", { sessionId: "sess-a" })]);
    expect(mine.subagentPhase).toEqual({ "fl/w1": "running" });
    const theirs = after([...own, status("other/w1", "running", "other", { sessionId: "sess-b" })]);
    expect(theirs.subagentPhase).toEqual({});
  });
});
