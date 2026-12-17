// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import "./testkit";
import { ContextWindowField } from "./ContextWindowField";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Field({ initial = "", unit }: { initial?: string; unit?: "byte" | "KB" | "MB" }) {
  const [value, setValue] = useState(initial);
  return <>
    <ContextWindowField value={value} onChange={setValue} label="上下文窗口" defaultUnit={unit} />
    <output data-testid="stored">{value}</output>
  </>;
}

const input = () => screen.getByLabelText("上下文窗口") as HTMLInputElement;
const unitButton = () => screen.getByRole("button", { name: "上下文窗口单位" }) as HTMLButtonElement;
const preview = () => document.querySelector<HTMLElement>('[data-action="context-window-tokens"]')!.textContent;
const stored = () => screen.getByTestId("stored").textContent;

async function pick(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(unitButton());
  await user.click(screen.getByRole("menuitemradio", { name }));
}

describe("context window field", () => {
  it("defaults to byte and stores a plain number unmultiplied", async () => {
    const user = userEvent.setup();
    render(<Field />);
    await user.type(input(), "128");
    expect(stored()).toBe("128");
  });

  it("converts a typed number in the default unit to tokens", async () => {
    const user = userEvent.setup();
    render(<Field unit="MB" />);
    await user.type(input(), "1");
    expect(preview()).toContain("1,048,576");
    expect(stored()).toBe("1048576");
  });

  it("keeps a saved token count in byte, not an ugly fraction of the default unit", () => {
    render(<Field initial="32000" unit="MB" />);
    expect(input().value).toBe("32000");
    expect(unitButton().textContent).toContain("byte");
    expect(stored()).toBe("32000");
  });

  it("switching unit from byte rewrites the number but keeps the token count", async () => {
    const user = userEvent.setup();
    render(<Field initial="131072" />);
    expect(input().value).toBe("131072");
    await pick(user, "KB");
    expect(input().value).toBe("128");
    expect(stored()).toBe("131072");
  });

  it("updates the read-only preview as the reader types, without putting it in the input", async () => {
    const user = userEvent.setup();
    render(<Field unit="MB" />);
    await user.type(input(), "2");
    expect(preview()).toContain("2,097,152");
    expect(input().value).toBe("2");
    expect(stored()).toBe("2097152");
  });

  it("the unit is a real button with a small choice menu", async () => {
    const user = userEvent.setup();
    render(<Field />);
    expect(unitButton().tagName).toBe("BUTTON");
    await user.click(unitButton());
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(3);
  });
});
