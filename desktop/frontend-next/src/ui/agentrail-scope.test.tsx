// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import "./testkit";
import { Chrome } from "./Chrome";
import { boot, STORAGE } from "../i18n";
import { setSubagentRuns } from "./agentRail";
import type { SubagentRun, SubagentState } from "../port/subagent";
import type { SessionStatus } from "../port/session";

// Two sessions side by side: the badge belongs to the one in front, and the
// other one's delegates are none of its business.
const A = "pane-a";
const B = "pane-b";
const run = (ref: string, state: SubagentState): SubagentRun => ({
  ref, name: ref, kind: "task", model: "m", state, startedAt: 0, updatedAt: 0,
});
const three = [run("a", "completed"), run("b", "completed"), run("c", "completed")];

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
  setSubagentRuns(A, []);
  setSubagentRuns(B, []);
});

describe("the badge names the session in front", () => {
  it("counts the focused session's sub-agents and not another's", () => {
    setSubagentRuns(A, three);
    setSubagentRuns(B, []);

    chrome(A);
    expect(badge()?.textContent).toContain("3 个子智能体");
  });

  it("says nothing for a session that spawned none, even after another did", () => {
    setSubagentRuns(A, three);
    setSubagentRuns(B, []);

    chrome(B);
    expect(badge()).toBe(null);
  });

  it("keeps each session's count to itself", () => {
    setSubagentRuns(A, three);
    setSubagentRuns(B, [run("x", "running")]);

    chrome(B);
    expect(badge()?.textContent).toContain("1 个子智能体");
  });

  it("shows a session's own count again when the reader comes back to it", () => {
    setSubagentRuns(A, three);
    setSubagentRuns(B, []);

    cleanup();
    chrome(A);
    expect(badge()?.textContent).toContain("3 个子智能体");
  });
  it("counts running runs as running — never reports them complete", () => {
    setSubagentRuns(A, [run("a", "running"), run("b", "running"), run("c", "running")]);
    chrome(A);
    expect(badge()?.textContent).toContain("3 个子智能体");
    expect(badge()?.querySelector(".agentrail-live")?.textContent).toBe("3");
    expect(badge()?.querySelector(".agentrail-done")).toBeNull();
  });

  it("drops the running count once the runs complete", () => {
    setSubagentRuns(A, [run("a", "running")]);
    chrome(A);
    expect(badge()?.querySelector(".agentrail-live")?.textContent).toBe("1");
    act(() => { setSubagentRuns(A, [run("a", "completed")]); });
    expect(badge()?.querySelector(".agentrail-live")).toBeNull();
    expect(badge()?.textContent).toContain("1 个子智能体");
  });

  it("keeps the badge one short line with no per-state words", () => {
    setSubagentRuns(A, [run("a", "running"), run("b", "completed"), run("c", "failed")]);
    chrome(A);
    const text = badge()?.textContent ?? "";
    expect(text).toContain("3 个子智能体");
    // No wordy "3 完成 / 1 排队 / 1 失败" that wraps the crumb row.
    expect(text).not.toContain("完成");
    expect(text).not.toContain("失败");
    expect(text).not.toContain("排队");
  });

});
