// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "./testkit";
import { Composer } from "./Composer";
import { MockPort } from "../port/mock";
import type { AgentPort, ApprovalMode, Completion, Preset, SessionStatus } from "../port/port";

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

const status = (over: Partial<SessionStatus> = {}) =>
  ({
    preset: "balanced" as Preset,
    effort: "auto",
    toolApprovalMode: "ask" as ApprovalMode,
    plan: false,
    modelRef: "deepseek/deepseek-v4-pro",
    ...over,
  }) as SessionStatus;

const catalog: Completion = {
  kind: "slash",
  from: 0,
  to: 1,
  query: "/",
  items: [
    { label: "/review", insert: "/review ", kind: "skill", hint: "把这一轮的改动从头看一遍",
      args: [{ name: "since", description: "从哪一次提交看起", required: true }], moreArgs: 2 },
    { label: "/compact", insert: "/compact ", kind: "builtin", hint: "把上下文收短一点" },
  ],
};

async function draw() {
  const port = new MockPort();
  vi.spyOn(port, "complete").mockResolvedValue(catalog);
  const view = render(
    <Composer
      port={port as unknown as AgentPort}
      status={status()}
      running={false}
      focus={0}
      onSubmit={vi.fn(async () => true)}
      onChanged={vi.fn()}
      onError={vi.fn()}
    />,
  );
  const box = view.container.querySelector('textarea[aria-label="任务输入"]') as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: "/", selectionStart: 1 } });
  await screen.findByRole("option", { name: /review/ });
  return { box, view };
}

it("says the whole command beside the list, not only the line the row had room for", async () => {
  await draw();
  const panel = screen.getByRole("dialog");
  expect(panel.getAttribute("aria-label")).toBe("review 的详情");
  expect(panel.textContent).toContain("把这一轮的改动从头看一遍");
  expect(panel.textContent).toContain("since 必填 · 从哪一次提交看起");
  expect(panel.textContent).toContain("还有 2 项");
});

it("follows the highlighted row, so moving down reads the next command in full", async () => {
  const { box } = await draw();
  fireEvent.keyDown(box, { key: "ArrowDown" });
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("把上下文收短一点"));
});

it("walks to the next command from the panel itself and keeps the list in step", async () => {
  await draw();
  const body = screen.getByRole("dialog").querySelector(".skilldetail-body")!;
  fireEvent.focus(body);
  fireEvent.keyDown(body, { key: "ArrowRight" });
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("把上下文收短一点"));
  expect(screen.getByRole("option", { name: /compact/ }).getAttribute("aria-selected")).toBe("true");
});
