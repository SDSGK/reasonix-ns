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

  // The panel is a reader. A child is steered from the conversation, not from
  // a box here: the reply input was never reliable and is gone for both states.
  it("offers no reply box for a running or a finished run", async () => {
    const { unmount } = render(<AgentRunView port={portWith("completed")} run={{ ref: "sa_1", name: NAME }} shown />);
    await waitFor(() => expect(document.querySelector(".who")).not.toBeNull());
    expect(screen.queryByRole("textbox")).toBeNull();
    unmount();
    render(<AgentRunView port={portWith("running")} run={{ ref: "sa_1", name: NAME }} shown />);
    await waitFor(() => expect(document.querySelector(".who")).not.toBeNull());
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("carries no wording the interface no longer asks for", () => {
    expect("subagent.tab.continue_note" in MESSAGES).toBe(false);
  });
});
