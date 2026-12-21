// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "./testkit";
import { AgentRunView } from "./AgentRunView";
import type { AgentPort } from "../port/port";
import type { SubagentRun, SubagentTranscript } from "../port/subagent";

afterEach(cleanup);

const run = (over: Partial<SubagentRun> = {}): SubagentRun =>
  ({ ref: "sa_1", name: "audit", kind: "task", model: "deepseek/pro", state: "running", startedAt: 1, updatedAt: 2, ...over });

const page = (over: Partial<SubagentTranscript> = {}): SubagentTranscript => ({
  run: run(),
  messages: [{ role: "assistant", content: "first", msgIndex: 1 }],
  after: 0,
  next: 1,
  total: 1,
  live: false,
  ...over,
});

function portWith(state: SubagentRun["state"]): AgentPort {
  return {
    workspaceImageURL: () => "",
    subagentTranscript: vi.fn(async () => page({ run: run({ state }) })),
    subagentContinue: vi.fn(async (ref: string) => ({ ref, answer: "done" })),
  } as unknown as AgentPort;
}

// The sub-agent panel is a reader. Steering a child from a box here was never
// reliable, so the input is gone in every state; a child is steered from the
// conversation instead. The transcript is still shown and still pollable.
describe("the sub-agent panel has no reply box", () => {
  it.each(["running", "completed"] as const)("offers no input for a %s run", async (state) => {
    const port = portWith(state);
    render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown />);
    await screen.findByText(/first/);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(port.subagentContinue).not.toHaveBeenCalled();
  });
});
