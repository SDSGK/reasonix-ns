// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AskCard } from "./AskCard";
import type { Item } from "../../state/session";

afterEach(cleanup);

const item = (answered?: string[][]): Extract<Item, { t: "ask" }> => ({
  t: "ask", id: "row", ask: { id: "ask-1", questions: [{ id: "q", prompt: "Pick", options: [{ label: "A" }, { label: "B" }] }] }, answered,
});

it("offers the side conversation to a question that has no answer yet", async () => {
  const onOpenSide = vi.fn();
  render(<AskCard item={item()} onAnswer={vi.fn()} {...{ onOpenSide }} />);
  const button = screen.getByRole("button", { name: "辅助会话" });
  expect(button).toBeTruthy();
  expect(screen.getByText("不知道如何回答？点击此处可以打开")).toBeTruthy();
  await userEvent.click(button);
  expect(onOpenSide).toHaveBeenCalledTimes(1);
});

it("takes the side conversation away once the question is answered", () => {
  render(<AskCard item={item([["A"]])} onAnswer={vi.fn()} {...{ onOpenSide: vi.fn() }} />);
  expect(screen.queryByRole("button", { name: "辅助会话" })).toBeNull();
});

it("keeps the side conversation out of a card that has no side conversation", () => {
  render(<AskCard item={item()} onAnswer={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "辅助会话" })).toBeNull();
});

it("says so when the side conversation cannot be opened", async () => {
  const onOpenSide = vi.fn().mockRejectedValue(new Error("offline"));
  render(<AskCard item={item()} onAnswer={vi.fn()} {...{ onOpenSide }} />);
  await userEvent.click(screen.getByRole("button", { name: "辅助会话" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("offline"));
});
