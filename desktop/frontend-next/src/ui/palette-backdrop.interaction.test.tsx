// @vitest-environment jsdom
import "./testkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Palette, type Command } from "./Palette";

afterEach(cleanup);

const commands: Command[] = [
  { id: "new", label: "新建会话", icon: "plus", keywords: "new", run: vi.fn() },
];
const props = () => ({ open: true, onClose: vi.fn(), commands, tree: [], onOpenSession: vi.fn() });

// jsdom has no cascade, so read the authored rules: the blur and its opt-outs
// are the product here, not a number duplicated from the stylesheet.
function veilRules(): string {
  return readFileSync(resolve(process.cwd(), "src/design/palette.css"), "utf8");
}

describe("palette search backdrop", () => {
  it("blurs the page behind the palette and lets reduced-motion and reduced-effects turn it off", () => {
    const css = veilRules();
    const veil = css.match(/\.palette-veil\s*\{[^}]*\}/)?.[0] ?? "";
    expect(veil).toMatch(/backdrop-filter:\s*blur\(6px\)/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^{]*\{[^}]*\.palette-veil[^}]*backdrop-filter:\s*none/);
    expect(css).toMatch(/\[data-effects="reduced"\]\s*\.palette-veil\s*\{[^}]*backdrop-filter:\s*none/);
  });

  it("keeps the veil clickable, modal, and focused on the input", async () => {
    const p = props();
    const { container } = render(<Palette {...p} />);
    const veil = container.querySelector(".palette-veil");
    expect(veil).not.toBeNull();
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("textbox"));

    // Clicking the sheet itself must not dismiss; only the surrounding veil does.
    fireEvent.mouseDown(dialog);
    expect(p.onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(veil!);
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it("still closes on Escape and traps Tab inside the sheet", async () => {
    const user = userEvent.setup();
    const p = props();
    render(<Palette {...p} />);
    await user.keyboard("{Escape}");
    expect(p.onClose).toHaveBeenCalledTimes(1);
    await user.tab();
    expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
  });
});
