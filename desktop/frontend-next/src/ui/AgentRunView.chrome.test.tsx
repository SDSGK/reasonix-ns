// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import "./testkit";
import { AgentRunView } from "./AgentRunView";
import { MESSAGES } from "../i18n/msg";
import type { AgentPort } from "../port/port";
import type { SubagentRun, SubagentTranscript } from "../port/subagent";

afterEach(cleanup);

const NAME = "一个名字很长的子代理它自己都念不完";

const run = (over: Partial<SubagentRun> = {}): SubagentRun =>
  ({ ref: "sa_1", name: NAME, kind: "task", model: "deepseek/pro", state: "running", startedAt: 1, updatedAt: 2, ...over });

function portWith(state: SubagentRun["state"], parentCall?: string): AgentPort {
  const page: SubagentTranscript = {
    run: run({ state, parentCall }),
    messages: [{ role: "assistant", content: "an answer", msgIndex: 0 }],
    after: 0,
    next: 1,
    total: 1,
    live: state === "running",
  };
  return {
    workspaceImageURL: () => "",
    subagentTranscript: vi.fn(async () => page),
  } as unknown as AgentPort;
}

const note = () => document.querySelector<HTMLElement>(".agentrun-note");

// The header names the sub-agent. A name longer than the panel is cut short
// on screen, so the whole name has to be reachable another way.
describe("the sub-agent panel's header", () => {
  it("names the sub-agent and keeps the whole name in its title", async () => {
    render(<AgentRunView port={portWith("running")} run={{ ref: "sa_1", name: NAME }} shown />);
    await waitFor(() => expect(document.querySelector(".who")).not.toBeNull());
    const who = document.querySelector<HTMLElement>(".who")!;
    expect(who.textContent).toBe(NAME);
    expect(who.getAttribute("title")).toBe(NAME);
  });
});

// A run that still works says nothing about itself: the note that stood there
// said only what the input box already said.
describe("the note under a sub-agent's transcript", () => {
  it("says nothing while the run still works", async () => {
    render(
      <AgentRunView
        port={portWith("running", "call-9")}
        run={{ ref: "sa_1", name: NAME }}
        shown
        onShowCall={() => {}}
      />,
    );
    await waitFor(() => expect(note()).not.toBeNull());
    expect(note()?.textContent).not.toContain("直接发给");
    expect(note()?.textContent?.trim()).toBe("回到对话里那一组");
  });

  it("says a run that has ended can still be corrected", async () => {
    render(<AgentRunView port={portWith("completed")} run={{ ref: "sa_1", name: NAME }} shown />);
    expect(await screen.findByText(/仍可继续纠正/)).toBeTruthy();
    expect(screen.queryByText(/不能再发消息/)).toBeNull();
  });

  // A finished run opens one more round (or takes a late correction), so the
  // box must be there for both states — not only while the run is live.
  it("offers a reply box for a finished run as well as a running one", async () => {
    const { unmount } = render(<AgentRunView port={portWith("completed")} run={{ ref: "sa_1", name: NAME }} shown />);
    expect(await screen.findByRole("textbox")).toBeTruthy();
    unmount();
    render(<AgentRunView port={portWith("running")} run={{ ref: "sa_1", name: NAME }} shown />);
    expect(await screen.findByRole("textbox")).toBeTruthy();
  });

  it("carries no wording the interface no longer asks for", () => {
    expect("subagent.tab.continue_note" in MESSAGES).toBe(false);
  });
});
