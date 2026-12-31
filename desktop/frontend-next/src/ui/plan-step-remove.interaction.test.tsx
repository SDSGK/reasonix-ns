// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { Plan } from "./Plan";
import { PlanFold } from "./PlanFold";
import { PlanSteps, removePlanStep, resetRemovedSteps, stepKeys, type PlanSteerPort } from "./PlanSteps";
import type { PlanStep } from "../state/session";

const steps: PlanStep[] = [
  { text: "A", status: "completed" },
  { text: "B", status: "completed" },
  { text: "C", status: "in_progress", activeForm: "正在做C" },
  { text: "D", status: "pending" },
];

const steer = vi.fn(async (_text: string, _opts?: { origin?: "host" }) => (
  { itemId: "q1", disposition: "steer_accepted" } as const
));
const port = { steer } as unknown as PlanSteerPort;

const btn = (root: HTMLElement, key: string) =>
  root.querySelector<HTMLButtonElement>(`[data-action="plan.step-remove"][data-target="${key}"]`)!;

const flushNotice = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(800); }); };

beforeEach(() => { vi.useFakeTimers(); resetRemovedSteps(); steer.mockClear(); });
afterEach(() => { cleanup(); resetRemovedSteps(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("manually removing a plan step", () => {
  it("offers removal only on pending steps, not completed or in-progress ones", () => {
    const view = render(<>
      <div data-testid="card"><Plan steps={steps} port={port} /></div>
      <div data-testid="peek"><PlanSteps steps={steps} state="moving" port={port} /></div>
    </>);
    const card = view.getByTestId("card");
    const peek = view.getByTestId("peek");
    // A, B (done) and C (in hand) cannot be removed; only D (pending) can.
    for (const root of [card, peek]) {
      expect(root.querySelectorAll('[data-action="plan.step-remove"]')).toHaveLength(1);
      expect(root.querySelector('[data-target="D"]')).toBeTruthy();
      expect(root.querySelector('[data-target="A"]')).toBeNull();
      expect(root.querySelector('[data-target="C"]')).toBeNull();
    }
    expect(within(card).getAllByRole("button", { name: "移除该步" })).toHaveLength(1);
  });

  it("removes the clicked step from both views and recomputes done / total", () => {
    const view = render(<>
      <div data-testid="card"><Plan steps={steps} port={port} /></div>
      <div data-testid="peek"><PlanSteps steps={steps} state="moving" port={port} /></div>
    </>);
    const card = view.getByTestId("card");
    const peek = view.getByTestId("peek");
    expect(card.querySelector(".lbl .c")?.textContent).toBe("2 / 4");

    fireEvent.click(btn(card, "D"));

    // D was pending: done stays two, total drops to three.
    expect(card.querySelector(".lbl .c")?.textContent).toBe("2 / 3");
    expect(card.textContent).not.toContain("D");
    expect(peek.querySelectorAll(".plan-step")).toHaveLength(3);
    expect(peek.textContent).not.toContain("D");
    // The step in hand is recomputed on the remaining rows, not the old index.
    expect(card.querySelectorAll(".s[data-now]")).toHaveLength(1);
  });

  it("keeps the two views in sync when the delete is clicked in the peek", () => {
    const view = render(<>
      <div data-testid="card"><Plan steps={steps} port={port} /></div>
      <div data-testid="peek"><PlanSteps steps={steps} state="moving" port={port} /></div>
    </>);
    const card = view.getByTestId("card");
    const peek = view.getByTestId("peek");

    fireEvent.click(btn(peek, "D"));

    // D was the pending step; done stays two while total drops to three.
    expect(card.querySelector(".lbl .c")?.textContent).toBe("2 / 3");
    expect(card.textContent).not.toContain("D");
    expect(peek.querySelectorAll(".plan-step")).toHaveLength(3);
  });

  it("silently notifies the model with a host-authored steer, never a user turn", async () => {
    const view = render(<Plan steps={steps} port={port} />);
    fireEvent.click(btn(view.container, "D"));
    await flushNotice();

    expect(steer).toHaveBeenCalledTimes(1);
    const [text, opts] = steer.mock.calls[0]!;
    expect(text).toContain("用户手动取消了该计划步");
    expect(text).toContain("D");
    expect(opts).toEqual({ origin: "host" });
    // The notice is never painted as a visible message or composer draft.
    expect(document.body.textContent).not.toContain("用户手动取消了该计划步");
  });

  it("never sends the same cancellation twice", async () => {
    const key = stepKeys(steps)[1]!;
    removePlanStep(key, "B", port);
    removePlanStep(key, "B", port);
    await flushNotice();
    expect(steer).toHaveBeenCalledTimes(1);
  });

  it("merges rapid removals into a single notice", async () => {
    const many: PlanStep[] = ["A", "B", "C", "D", "E"].map((text) => ({ text, status: "pending" }));
    const view = render(<PlanSteps steps={many} state="proposed" port={port} />);
    for (const key of ["A", "B", "C", "D"]) {
      fireEvent.click(btn(view.container, key));
    }
    expect(view.container.querySelectorAll(".plan-step")).toHaveLength(1);
    await flushNotice();
    expect(steer).toHaveBeenCalledTimes(1);
    const [text, opts] = steer.mock.calls[0]!;
    expect(text).toContain("4");
    expect(opts).toEqual({ origin: "host" });
  });

  it("clears the plan strip when all steps are removed locally", () => {
    const one: PlanStep[] = [{ text: "only", status: "pending" }];
    const view = render(<PlanFold plan={one} shown cardInView={false} port={port} />);
    expect(view.container.querySelector(".studio-todo")).not.toBeNull();
    expect(view.container.textContent).toContain("第 1 / 1 步");
    fireEvent.click(view.container.querySelector<HTMLButtonElement>(".studio-todo-sum")!);
    fireEvent.click(btn(view.container, "only"));
    expect(view.container.querySelector(".studio-todo")).toBeNull();
  });

  it("clears the whole plan from the expanded strip and drops it in the kernel", async () => {
    const clearPlan = vi.fn(async () => {});
    const clearPort = { steer, clearPlan } as unknown as PlanSteerPort;
    const view = render(<>
      <div data-testid="card"><Plan steps={steps} port={clearPort} /></div>
      <PlanFold plan={steps} shown cardInView={false} port={clearPort} />
    </>);
    fireEvent.click(view.container.querySelector<HTMLButtonElement>(".studio-todo-sum")!);
    const clear = view.container.querySelector<HTMLButtonElement>('[data-action="plan.clear"]')!;
    expect(clear.textContent).toBe("清空计划");
    fireEvent.click(clear);
    await act(async () => { await Promise.resolve(); });
    expect(clearPlan).toHaveBeenCalledTimes(1);
    // The strip and the card both disappear, and no steer message is sent.
    expect(view.container.querySelector(".studio-todo")).toBeNull();
    expect(view.getByTestId("card").querySelector('[data-b="plan"]')).toBeNull();
    expect(steer).not.toHaveBeenCalled();
  });

  it("offers the clear action only when the port can clear the kernel plan", () => {
    const view = render(<PlanFold plan={steps} shown cardInView={false} port={port} />);
    fireEvent.click(view.container.querySelector<HTMLButtonElement>(".studio-todo-sum")!);
    expect(view.container.querySelector('[data-action="plan.clear"]')).toBeNull();
  });

  it("hides the block once the last step is removed", () => {
    const one: PlanStep[] = [{ text: "only", status: "pending" }];
    const view = render(<Plan steps={one} port={port} />);
    expect(view.container.querySelector('[data-b="plan"]')).not.toBeNull();
    fireEvent.click(btn(view.container, "only"));
    expect(view.container.querySelector('[data-b="plan"]')).toBeNull();
  });
});
