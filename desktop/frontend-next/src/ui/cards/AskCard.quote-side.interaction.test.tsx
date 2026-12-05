// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AskCard } from "./AskCard";
import type { Item } from "../../state/session";

afterEach(cleanup);

const item = (over: Partial<Extract<Item, { t: "ask" }>["ask"]> = {}): Extract<Item, { t: "ask" }> => ({
  t: "ask",
  id: "row",
  ask: {
    id: "ask-1",
    questions: [
      {
        id: "q",
        prompt: "Pick",
        options: [
          { label: "方案 A", description: "先看架构" },
          { label: "方案 B", description: "再看契约" },
        ],
      },
    ],
    ...over,
  },
});

describe("taking an option to the side conversation", () => {
  // The option's own name carries its description too, so it is matched by
  // its beginning: the button that takes it over starts with 「把」.
  const option = (label: string) => screen.getByRole("button", { name: new RegExp(`^${label}`) });

  it("puts the option's text on the side side, and answers nothing here", async () => {
    const onQuoteSide = vi.fn();
    const onAnswer = vi.fn(async () => {});
    render(<AskCard item={item()} onAnswer={onAnswer} {...{ onQuoteSide }} />);

    await userEvent.click(screen.getByRole("button", { name: "把「方案 A」带到辅助会话里问" }));
    expect(onQuoteSide).toHaveBeenCalledTimes(1);
    expect(onQuoteSide.mock.calls[0]![0]).toContain("方案 A");
    expect(onQuoteSide.mock.calls[0]![0]).toContain("先看架构");
    // Looking an option into the side conversation is not answering it.
    expect(onAnswer).not.toHaveBeenCalled();
    expect(option("方案 A").getAttribute("aria-pressed")).toBe("false");
  });

  it("brings several options over, one after another", async () => {
    const onQuoteSide = vi.fn();
    const onAnswer = vi.fn(async () => {});
    render(<AskCard item={item()} onAnswer={onAnswer} {...{ onQuoteSide }} />);

    await userEvent.click(screen.getByRole("button", { name: "把「方案 A」带到辅助会话里问" }));
    await userEvent.click(screen.getByRole("button", { name: "把「方案 B」带到辅助会话里问" }));
    expect(onQuoteSide).toHaveBeenCalledTimes(2);
    expect(onQuoteSide.mock.calls[0]![0]).toContain("方案 A");
    expect(onQuoteSide.mock.calls[1]![0]).toContain("方案 B");
  });

  it("leaves the option itself answerable, and the button beside it does not answer", async () => {
    const onQuoteSide = vi.fn();
    const onAnswer = vi.fn(async () => {});
    render(<AskCard item={item()} onAnswer={onAnswer} {...{ onQuoteSide }} />);

    await userEvent.click(option("方案 A"));
    await waitFor(() => expect(option("方案 A").getAttribute("aria-pressed")).toBe("true"));
    // The question mark is its own button: pressing it never picks the option.
    await userEvent.click(screen.getByRole("button", { name: "把「方案 A」带到辅助会话里问" }));
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("offers no question mark where there is no side conversation to take it to", () => {
    render(<AskCard item={item()} onAnswer={vi.fn(async () => {})} />);
    expect(screen.queryByRole("button", { name: /带到辅助会话里问/ })).toBeNull();
  });
});
