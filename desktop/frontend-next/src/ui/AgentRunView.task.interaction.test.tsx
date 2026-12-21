// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import "./testkit";
import { AgentRunView } from "./AgentRunView";
import { MockPort } from "../port/mock";
import type { AgentPort } from "../port/port";
import type { SubagentRun, SubagentTranscript } from "../port/subagent";

afterEach(cleanup);

const run = (extra: Partial<SubagentRun> = {}): SubagentRun => ({
  ref: "sa_test",
  name: "a run",
  kind: "task",
  model: "m",
  state: "completed",
  startedAt: 0,
  updatedAt: 0,
  ...extra,
});

/** A port whose run carries the given task and whose transcript's first user
 *  message is the words the person used to ask for it. */
function portWith(task: string | undefined, said: string): AgentPort {
  const base = new MockPort() as unknown as AgentPort;
  return {
    ...base,
    subagentTranscript: async (): Promise<SubagentTranscript> => ({
      run: run(task === undefined ? {} : { task }),
      messages: [
        { role: "user", content: said, msgIndex: 0 },
        { role: "assistant", content: "an answer", msgIndex: 1 },
      ],
      after: 0,
      next: 2,
      total: 2,
      live: false,
    }),
  } as unknown as AgentPort;
}

const taskBox = () => document.querySelector(".agentrun-task p");

/** A port whose run keeps its task in the record and whose transcript starts
 *  with a host-authored task message, which fromHistory strips — leaving the
 *  first assistant turn at the head of the rebuilt items. */
function portWithStrippedTask(reasoning: string): AgentPort {
  const base = new MockPort() as unknown as AgentPort;
  return {
    ...base,
    subagentTranscript: async (): Promise<SubagentTranscript> => ({
      run: run({ task: "the task from the record" }),
      messages: [
        { role: "user", content: "the task from the record", hostAuthored: true, msgIndex: 0 },
        { role: "assistant", content: "an answer", reasoning, msgIndex: 1 },
      ],
      after: 0,
      next: 2,
      total: 2,
      live: false,
    }),
  } as unknown as AgentPort;
}

// The sub-agent's thinking is the work worth watching. It was sliced away when
// the task message was host-authored: fromHistory strips it, so the first
// surviving item was the assistant turn, and slicing by task removed it.
it("renders the first assistant turn's thinking when the task message is stripped", async () => {
  const { container } = render(
    <AgentRunView port={portWithStrippedTask("the thinking that must show")} run={{ ref: "sa_test", name: "a run" }} shown />,
  );
  await waitFor(() => expect(taskBox()).not.toBeNull());
  expect(container.querySelector("details.think")).not.toBeNull();
  expect(container.textContent).toContain("the thinking that must show");
});

// The panel shows the task the main session handed over. The words the person
// used to ask for it are not the task, and reading them as the task is what
// made the panel read as one line of nothing.
it("shows the task the record kept, not the words that asked for it", async () => {
  render(
    <AgentRunView
      port={portWith("改一处，然后说清为什么。", "可以 统一修复一下")}
      run={{ ref: "sa_test", name: "a run" }}
      shown
    />,
  );
  await waitFor(() => expect(taskBox()).not.toBeNull());
  expect(taskBox()?.textContent).toContain("改一处，然后说清为什么。");
  expect(taskBox()?.textContent).not.toContain("可以 统一修复一下");
});

// A record written before the task was kept beside the run still renders: the
// panel falls back to the transcript's own first message.
it("falls back to the transcript when the record kept no task", async () => {
  render(
    <AgentRunView
      port={portWith(undefined, "只读地过一遍安全面")}
      run={{ ref: "sa_test", name: "a run" }}
      shown
    />,
  );
  await waitFor(() => expect(taskBox()).not.toBeNull());
  expect(taskBox()?.textContent).toContain("只读地过一遍安全面");
});

// The count says how much work the task is, so a long task does not read as a
// sentence.
it("says how long the task is", async () => {
  render(
    <AgentRunView
      port={portWith("一二三四五六七八九十", "x")}
      run={{ ref: "sa_test", name: "a run" }}
      shown
    />,
  );
  await waitFor(() => expect(taskBox()).not.toBeNull());
  expect(document.querySelector(".agentrun-task-count")?.textContent).toContain("10");
});
