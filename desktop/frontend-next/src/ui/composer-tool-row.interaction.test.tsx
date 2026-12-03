// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "./testkit";
import { Composer } from "./Composer";
import { MockPort } from "../port/mock";
import type { AgentPort, ApprovalMode, Preset, SessionStatus } from "../port/port";

// The composer's tool row is read left to right, and the two that work on
// what is being written belong beside the model that would answer them.
// Where they stand is a question of order, and the order that is seen is the
// order the keyboard walks: a button that is drawn on one side of the row
// and reached from the other is a button nobody can find.
afterEach(cleanup);

const status = {
  preset: "balanced" as Preset, effort: "auto", toolApprovalMode: "ask" as ApprovalMode,
  plan: false, modelRef: "deepseek/deepseek-v4-pro",
} as SessionStatus;

function draw() {
  const r = render(
    <Composer port={new MockPort() as unknown as AgentPort} status={status} running={false}
      onSubmit={vi.fn()} onChanged={vi.fn()} onError={vi.fn()} />,
  );
  return r.container;
}

const row = (box: HTMLElement) => box.querySelector<HTMLElement>(".turntools")!;
const model = (box: HTMLElement) => box.querySelector<HTMLElement>(".studio-model-group")!;

describe("the composer's tool row", () => {
  it("keeps the way to bring work in first, and gives it a frame of its own", () => {
    const tools = row(draw());
    const add = tools.querySelector<HTMLElement>('[aria-label="添加附件"]')!;
    expect(add).not.toBeNull();
    expect(tools.firstElementChild).toBe(add);
    expect(add.classList.contains("studio-addfile")).toBe(true);
  });

  it("stands the rewrite just left of the model picker", () => {
    const box = draw();
    const tools = row(box);
    const refine = tools.querySelector<HTMLElement>('[data-action="prompt.refine"]')!;
    const picker = model(box);
    expect(refine).not.toBeNull();
    // The picker is to its right, and the rewrite is to the right of the
    // controls that bring work in.
    expect(refine.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const add = tools.querySelector<HTMLElement>('[aria-label="添加附件"]')!;
    expect(add.compareDocumentPosition(refine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
