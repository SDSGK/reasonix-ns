// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { Composer } from "./Composer";
import { MockPort } from "../port/mock";
import type { AgentPort, SessionStatus } from "../port/port";
import { t } from "../i18n";

const EXPAND_CSS = resolve(process.cwd(), "src/styles/composer-expand.css");
const ORIGINAL_WIDTH = window.innerWidth;
const longBody = Array.from({ length: 81 }, (_, i) => `line ${i}`).join("\n");

const status = () =>
  ({ preset: "balanced" as const, effort: "auto", toolApprovalMode: "ask" as const, plan: false, modelRef: "deepseek/deepseek-v4-pro" }) as SessionStatus;

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
}

function rect(left: number, top: number, width: number, height: number) {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

/** 让输入区有真实锚点，其余元素保持 jsdom 的零尺寸。 */
function stubAnchor(left = 120, top = 520) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("fmain") ? rect(left, top, 900, 64) : rect(0, 0, 0, 0);
  });
}

function cssRule(selector: string) {
  const css = readFileSync(EXPAND_CSS, "utf8");
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rule = css.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`));
  if (!rule) throw new Error(`missing CSS rule: ${selector}`);
  return rule[0];
}

async function openDialog() {
  const port = new MockPort();
  render(
    <Composer
      port={port as unknown as AgentPort}
      status={status()}
      running={false}
      onSubmit={vi.fn(async () => true)}
      onChanged={vi.fn()}
      onError={vi.fn()}
    />,
  );
  const box = screen.getByRole("combobox", { name: t("composer.task_input") }) as HTMLTextAreaElement;
  fireEvent.paste(box, { clipboardData: { files: [], getData: () => longBody } });
  const toggle = await screen.findByRole("button", { name: t("composer.expand_input") });
  await userEvent.setup().click(toggle);
  const panel = await screen.findByRole("dialog", { name: t("composer.expand_editor") });
  return { panel, box, toggle, backdrop: panel.parentElement as HTMLElement };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: ORIGINAL_WIDTH });
});

describe("composer expand float placement", () => {
  it("floats outside the input with an icon gutter and keeps the toggle visible", async () => {
    setViewportWidth(1280);
    stubAnchor();
    const { panel, backdrop } = await openDialog();
    expect(panel.getAttribute("data-fallback")).toBeNull();
    expect(backdrop.style.getPropertyValue("--composer-expand-anchor-left")).toBe("120px");
    expect(backdrop.style.getPropertyValue("--composer-expand-anchor-top")).toBe("520px");

    const icon = backdrop.querySelector<HTMLElement>(".composer-expand-float-toggle");
    expect(icon).toBeTruthy();
    expect(icon!.getAttribute("data-action")).toBe("composer.expand");
    expect(icon!.getAttribute("aria-label")).toBe(t("composer.collapse_input"));

    const rule = cssRule(".composer-expand-panel");
    expect(rule).toContain("position: fixed");
    // The dialog arrives centred in the viewport, not pinned to the input;
    // the head drag writes the two dx/dy variables into its transform.
    expect(rule).toContain("left: 50%");
    expect(rule).toContain("top: 50%");
    expect(rule).toContain("translate(-50%, -50%)");
    expect(rule).toContain("var(--composer-expand-dx");
    expect(rule).toContain("var(--composer-expand-dy");
    expect(rule).toContain("height: 60vh");
    expect(rule).not.toContain("!important");
    expect(cssRule(".composer-expand-float-toggle")).toContain("z-index: 1002");
  });

  it("falls back to the input's top-left corner when the float and gutter cannot fit", async () => {
    setViewportWidth(700);
    stubAnchor();
    const { panel, backdrop } = await openDialog();
    expect(panel.getAttribute("data-fallback")).toBe("corner");
    expect(backdrop.querySelector(".composer-expand-float-toggle")).toBeTruthy();

    const corner = cssRule('.composer-expand-panel[data-fallback="corner"]');
    expect(corner).toContain("top: var(--composer-expand-anchor-top");
    expect(corner).toContain("left: var(--composer-expand-anchor-left");
    expect(corner).toContain("100vw - var(--composer-expand-anchor-left");
    expect(corner).toContain("height: 60vh");
  });

  it("recomputes the placement when the window is resized", async () => {
    setViewportWidth(1280);
    stubAnchor();
    const { panel } = await openDialog();
    expect(panel.getAttribute("data-fallback")).toBeNull();
    setViewportWidth(700);
    fireEvent.resize(window);
    await waitFor(() => expect(panel.getAttribute("data-fallback")).toBe("corner"));
  });
});

describe("the expand dialog can be dragged by its head", () => {
  it("moves the panel from the head and resets to centre on reopen", async () => {
    setViewportWidth(1280);
    stubAnchor();
    const { panel, toggle } = await openDialog();
    const head = panel.querySelector<HTMLElement>('[data-drag-handle]')!;
    expect(head).toBeTruthy();
    // jsdom has no pointer capture; the handler only needs it not to throw.
    head.setPointerCapture = vi.fn();
    head.releasePointerCapture = vi.fn();
    const zero = { left: 0, top: 0, right: 0, bottom: 0 };
    expect(panel.style.getPropertyValue("--composer-expand-dx")).toBe("0px");

    fireEvent.pointerDown(head, { pointerId: 1, button: 0, clientX: 400, clientY: 300, ...zero });
    fireEvent.pointerMove(head, { pointerId: 1, clientX: 450, clientY: 330 });
    expect(panel.style.getPropertyValue("--composer-expand-dx")).toBe("50px");
    expect(panel.style.getPropertyValue("--composer-expand-dy")).toBe("30px");
    fireEvent.pointerUp(head, { pointerId: 1 });

    // Text in the body is not a drag handle: no handle, no drag.
    expect(panel.querySelector("textarea")!.hasAttribute("data-drag-handle")).toBe(false);

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.setup().click(toggle);
    const again = await screen.findByRole("dialog", { name: t("composer.expand_editor") });
    expect(again.style.getPropertyValue("--composer-expand-dx")).toBe("0px");
  });

  it("does not start a drag when the close button in the head is pressed", async () => {
    setViewportWidth(1280);
    stubAnchor();
    const { panel } = await openDialog();
    const close = panel.querySelector<HTMLElement>(".composer-expand-close")!;
    fireEvent.pointerDown(close, { pointerId: 2, button: 0, clientX: 10, clientY: 10 });
    expect(panel.style.getPropertyValue("--composer-expand-dx")).toBe("0px");
  });
});

describe("composer expand float keeps the layer contract", () => {
  it("still edits the shared draft and closes on Escape with focus restored", async () => {
    setViewportWidth(1280);
    stubAnchor();
    const { panel, box, toggle } = await openDialog();
    const area = panel.querySelector("textarea") as HTMLTextAreaElement;
    expect(document.activeElement).toBe(area);
    await userEvent.setup().type(area, "草稿");
    expect(box.value).toContain("草稿");

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(toggle);
  });

  it("collapses from the floating icon and still dismisses on the backdrop", async () => {
    setViewportWidth(1280);
    stubAnchor();
    const { toggle, backdrop } = await openDialog();
    const icon = backdrop.querySelector<HTMLElement>(".composer-expand-float-toggle")!;
    await userEvent.setup().click(icon);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(toggle);

    await userEvent.setup().click(toggle);
    const again = await screen.findByRole("dialog", { name: t("composer.expand_editor") });
    fireEvent.mouseDown(again.parentElement!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("held paste/quote edit dialog height", () => {
  it("uses the same generous height as the expand editor", () => {
    // Three panels share one opening rule; find the edit-specific one that
    // overrides height, not the shared block cssRule() would return first.
    const all = readFileSync(EXPAND_CSS, "utf8");
    // The height override is the last .composer-edit-panel block.
    const at = all.lastIndexOf(".composer-edit-panel {");
    expect(all.slice(at, at + 200)).toContain("height: 60vh");
    const area = cssRule(".composer-edit-panel .composer-edit-textarea");
    expect(area).toContain("flex: 1 1 auto");
    expect(area).toContain("min-height: 0");
  });
});
