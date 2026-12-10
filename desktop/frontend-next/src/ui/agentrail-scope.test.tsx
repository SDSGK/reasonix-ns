// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, renderHook } from "@testing-library/react";
import "./testkit";
import { Chrome } from "./Chrome";
import { boot, STORAGE } from "../i18n";
import { setAgentsRail, setSubagentRuns, useAgentsRail } from "./agentRail";
import type { SessionStatus } from "../port/session";

// Two sessions side by side: the badge belongs to the one in front, and the
// other one's delegates are none of its business.
const A = "pane-a";
const B = "pane-b";
const three = { running: 0, queued: 0, done: 3, failed: 0, total: 3 };

const status = { workspaceRoot: "/w", running: false } as SessionStatus;

/** The chrome as the window draws it, naming the session in front. */
const chrome = (scope: string) =>
  render(
    <Chrome
      port={null} status={status} workspace={null} title="会话" steer={0} account={null}
      theme="light" onTheme={() => {}} onFind={() => {}} view={"flow" as never} rows={0} surfaces={0}
      onView={() => {}} scope={scope}
    />,
  );

const badge = () => document.querySelector<HTMLElement>(".agentrail-badge");

beforeEach(() => {
  localStorage.setItem(STORAGE, "zh");
  boot();
});
afterEach(() => {
  cleanup();
  setAgentsRail(A, null);
  setAgentsRail(B, null);
  setSubagentRuns(A, []);
  setSubagentRuns(B, []);
});

describe("the badge names the session in front", () => {
  it("counts the focused session's sub-agents and not another's", () => {
    setAgentsRail(A, three);
    setAgentsRail(B, null);

    chrome(A);
    expect(badge()?.textContent).toContain("3 个子智能体");
  });

  it("says nothing for a session that spawned none, even after another did", () => {
    setAgentsRail(A, three);
    setAgentsRail(B, null);

    chrome(B);
    expect(badge()).toBe(null);
  });

  it("keeps each session's count to itself", () => {
    setAgentsRail(A, three);
    setAgentsRail(B, { running: 1, queued: 0, done: 0, failed: 0, total: 1 });

    chrome(B);
    expect(badge()?.textContent).toContain("1 个子智能体");
  });

  it("shows a session's own count again when the reader comes back to it", () => {
    setAgentsRail(A, three);
    setAgentsRail(B, null);

    cleanup();
    chrome(A);
    expect(badge()?.textContent).toContain("3 个子智能体");
  });
});

describe("the rail's own reading", () => {
  it("gives each session the count it reported", () => {
    setAgentsRail(A, three);
    setAgentsRail(B, { running: 1, queued: 0, done: 0, failed: 0, total: 1 });

    const a = renderHook(() => useAgentsRail(A));
    const b = renderHook(() => useAgentsRail(B));
    expect(a.result.current?.total).toBe(3);
    expect(b.result.current?.total).toBe(1);
  });

  it("reports nothing for a session that never said anything", () => {
    const b = renderHook(() => useAgentsRail(B));
    expect(b.result.current).toBe(null);
  });
});
