// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import "./testkit";
import { ContextWindowField } from "./ContextWindowField";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Field({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <>
    <ContextWindowField value={value} onChange={setValue} label="上下文窗口" />
    <output data-testid="stored">{value}</output>
  </>;
}

const input = () => screen.getByLabelText("上下文窗口") as HTMLInputElement;
const unit = () => screen.getByLabelText("上下文窗口单位") as HTMLSelectElement;
const preview = () => document.querySelector<HTMLElement>('[data-action="context-window-tokens"]')!.textContent;
const stored = () => screen.getByTestId("stored").textContent;

describe("context window field", () => {
  it("converts 1 MB to 1048576 tokens on the right and in the stored value", async () => {
    const user = userEvent.setup();
    render(<Field />);
    await user.type(input(), "1");
    await user.selectOptions(unit(), "MB");
    expect(preview()).toContain("1,048,576");
    expect(stored()).toBe("1048576");
  });

  it("converts 128 KB to 131072 and leaves byte unmultiplied", async () => {
    const user = userEvent.setup();
    render(<Field />);
    await user.type(input(), "128");
    await user.selectOptions(unit(), "KB");
    expect(preview()).toContain("131,072");
    expect(stored()).toBe("131072");
    await user.selectOptions(unit(), "byte");
    expect(preview()).toContain("128");
    expect(stored()).toBe("128");
  });

  it("shows an already-stored token count in byte units until a unit is chosen", () => {
    render(<Field initial="131072" />);
    expect(input().value).toBe("131072");
    expect(unit().value).toBe("byte");
    expect(stored()).toBe("131072");
  });

  it("updates the preview as the reader types", async () => {
    const user = userEvent.setup();
    render(<Field />);
    await user.selectOptions(unit(), "MB");
    await user.type(input(), "2");
    expect(preview()).toContain("2,097,152");
    expect(stored()).toBe("2097152");
  });
});
