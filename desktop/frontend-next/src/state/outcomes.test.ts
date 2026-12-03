import { describe, expect, it } from "vitest";
import { outcomeSeen, outcomeSeenAt, outcomeUnseen, sessionDot } from "./outcomes";
import type { TreeSession } from "../port/hub";

const row = (over: Partial<TreeSession>): TreeSession => ({ path: "/w/a.jsonl", name: "a", ...over });

describe("the sidebar dot", () => {
  it("says a finished turn is green while nobody has looked at it", () => {
    const session = row({ outcome: "completed", outcomeAt: 10, outcomeUnread: true });
    expect(sessionDot(session, undefined)).toBe("completed");
  });

  it("says a broken turn is red", () => {
    const session = row({ outcome: "failed", outcomeAt: 10, outcomeUnread: true });
    expect(sessionDot(session, undefined)).toBe("failed");
  });

  it("says a run waiting on the person is amber", () => {
    const session = row({ outcome: "awaiting", outcomeAt: 10, outcomeUnread: true });
    expect(sessionDot(session, undefined)).toBe("awaiting");
  });

  it("says nothing once the person has looked at it", () => {
    const session = row({ outcome: "completed", outcomeAt: 10, outcomeUnread: false });
    expect(sessionDot(session, undefined)).toBeUndefined();
  });

  it("says nothing for a turn the person stopped themselves", () => {
    const session = row({ outcome: "stopped", outcomeAt: 10, outcomeUnread: false });
    expect(sessionDot(session, undefined)).toBeUndefined();
  });

  it("shows a running turn as blue, whatever came before it", () => {
    const session = row({ outcome: "completed", outcomeAt: 10, outcomeUnread: true });
    expect(sessionDot(session, "running")).toBe("running");
  });
});

describe("looking at a conversation", () => {
  it("clears the dot at once, before the kernel answers", () => {
    const session = row({ outcome: "completed", outcomeAt: 10, outcomeUnread: true });
    expect(sessionDot(session, undefined)).toBe("completed");
    outcomeSeen("\n/w/a.jsonl", 10);
    expect(outcomeSeenAt("\n/w/a.jsonl")).toBe(10);
    expect(outcomeUnseen("\n/w/a.jsonl", 10, true)).toBe(false);
    expect(sessionDot(session, undefined)).toBeUndefined();
  });

  it("asks again for a later outcome", () => {
    outcomeSeen("\n/w/b.jsonl", 10);
    expect(outcomeUnseen("\n/w/b.jsonl", 20, true)).toBe(true);
    expect(outcomeUnseen("\n/w/b.jsonl", 10, true)).toBe(false);
  });

  it("does not ask when the kernel says the outcome is already seen", () => {
    expect(outcomeUnseen("\n/w/c.jsonl", 10, false)).toBe(false);
  });
});
