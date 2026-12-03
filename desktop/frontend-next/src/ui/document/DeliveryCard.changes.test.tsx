// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { DeliveryCard } from "./DeliveryCard";
import type { ReplyActions } from "../cards/SayCard";

afterEach(cleanup);

const actions = (): ReplyActions => ({
  onQuote: () => {},
  canRegenerate: () => false,
  canBranch: () => false,
  hasLaterTurns: () => false,
  onRegenerate: () => {},
  onBranch: () => {},
});

describe("the delivery card's account of what changed", () => {
  it("says how many lines each file gained and lost", () => {
    const { container } = render(<DeliveryCard files={[{ path: "a.ts", added: 12, removed: 3 }]} reply={actions()} />);
    const entry = container.querySelector(".delivery-open")!;
    expect(entry.textContent).toContain("+12");
    expect(entry.textContent).toContain("−3");
  });

  it("totals what the whole delivery changed", () => {
    const { container } = render(<DeliveryCard files={[{ path: "a.ts", added: 12, removed: 3 }, { path: "b.ts", added: 5 }]} reply={actions()} />);
    const total = container.querySelector(".delivery-total")!;
    expect(total.textContent).toContain("+17");
    expect(total.textContent).toContain("−3");
  });

  it("says nothing about files the conversation did not change", () => {
    render(<DeliveryCard files={[{ path: "a.ts" }]} reply={actions()} />);
    expect(screen.queryByText("共改动")).toBeNull();
    expect(screen.queryByText(/^\+/)).toBeNull();
  });

  it("offers the change the delivery recorded", async () => {
    const user = userEvent.setup();
    const opened: string[] = [];
    const reply = actions();
    reply.openDeliveredDiff = (path: string) => { opened.push(path); };
    render(<DeliveryCard files={[{ path: "a.ts", added: 2, removed: 1, diff: "--- a\n+++ b\n" }]} reply={reply} />);
    await user.click(screen.getByRole("button", { name: /^更多操作/ }));
    await user.click(screen.getByRole("menuitem", { name: "查看改动" }));
    expect(opened).toEqual(["a.ts"]);
  });

  it("offers no change for a file the conversation did not change", async () => {
    const user = userEvent.setup();
    render(<DeliveryCard files={[{ path: "a.ts" }]} reply={actions()} />);
    await user.click(screen.getByRole("button", { name: /^更多操作/ }));
    expect(screen.queryByRole("menuitem", { name: "查看改动" })).toBeNull();
  });
});
