// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import "./testkit";
import { SayCard, type ReplyActions } from "./cards/SayCard";
import type { Item } from "../state/session";

afterEach(() => {
  cleanup();
  document.getSelection()?.removeAllRanges();
});

const item: Extract<Item, { t: "say" }> = {
  t: "say",
  id: "a1",
  text: "第一段说明。\n\n第二段说明。",
  done: true,
};

function draw(reply: Partial<ReplyActions> = {}) {
  const actions: ReplyActions = {
    onQuote: vi.fn(),
    canRegenerate: () => false,
    hasLaterTurns: () => false,
    onRegenerate: vi.fn(),
    canBranch: () => false,
    onBranch: vi.fn(),
    ...reply,
  };
  render(<SayCard item={item} reply={actions} />);
  return actions;
}

// The floating bar belongs to a selection inside the answer, so the selection
// is made the way the browser makes it and the pointer is lifted over it.
async function selectInAnswer(text: string) {
  // The answer is a lazily loaded chunk, so the paragraph that holds the
  // passage appears a tick after the card does.
  const paragraph = await waitFor(() => {
    const el = [...document.querySelectorAll<HTMLElement>(".call .txt p")]
      .find((p) => p.textContent?.includes(text));
    if (!el) throw new Error("answer not rendered");
    return el;
  });
  const answer = paragraph.closest<HTMLElement>(".call .txt")!;
  const node = paragraph.firstChild!;
  const range = document.createRange();
  const at = node.textContent!.indexOf(text);
  range.setStart(node, at);
  range.setEnd(node, at + text.length);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent.mouseUp(answer);
  return answer;
}

it("offers the selected passage to the side question", async () => {
  const onQuoteToSide = vi.fn();
  draw({ onQuoteToSide });
  await selectInAnswer("第二段");
  const button = await screen.findByRole("button", { name: "引用到辅助会话" });
  await userEvent.click(button);
  expect(onQuoteToSide).toHaveBeenCalledOnce();
  expect(onQuoteToSide.mock.calls[0]![0]).toBe("第二段");
  // The bar is done with the passage once it has been handed over.
  await waitFor(() => expect(screen.queryByRole("button", { name: "引用到辅助会话" })).toBeNull());
});

it("quotes into the composer as well, and the two offers do not shadow each other", async () => {
  const onQuote = vi.fn();
  const onQuoteToSide = vi.fn();
  draw({ onQuote, onQuoteToSide });
  await selectInAnswer("第二段");
  await screen.findByRole("button", { name: "引用到辅助会话" });
  expect(screen.getByRole("button", { name: "引用选中内容" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "引用选中内容" }));
  expect(onQuote).toHaveBeenCalledOnce();
  expect(onQuoteToSide).not.toHaveBeenCalled();
});

it("does not offer the side question where there is no side question to offer", async () => {
  draw();
  await selectInAnswer("第二段");
  await screen.findByRole("button", { name: "引用选中内容" });
  expect(screen.queryByRole("button", { name: "引用到辅助会话" })).toBeNull();
});
