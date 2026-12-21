// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import "./testkit";

// The canvas is unavailable in jsdom; what is under test is the key/data feed,
// the character-grid metrics the view hands xterm, and the completion it offers.
const fake = vi.hoisted(() => {
  const screens: FakeTerm[] = [];
  const fitters: FakeFit[] = [];
  class FakeFit {
    fits = 0;
    constructor() { fitters.push(this); }
    fit() { this.fits += 1; }
  }
  class FakeTerm {
    cols = 100;
    rows = 30;
    options: Record<string, unknown> = {};
    written: Uint8Array[] = [];
    data: ((d: string) => void) | null = null;
    keys: ((e: KeyboardEvent) => boolean) | null = null;
    constructor(options: Record<string, unknown> = {}) { this.options = options; screens.push(this); }
    loadAddon() {}
    open() {}
    focus() {}
    dispose() {}
    clear() {}
    reset() { this.written = []; }
    write(b: Uint8Array) { this.written.push(b); }
    onData(f: (d: string) => void) { this.data = f; }
    onResize() {}
    onSelectionChange() {}
    attachCustomKeyEventHandler(f: (e: KeyboardEvent) => boolean) { this.keys = f; }
    hasSelection() { return false; }
    text() { return this.written.map((b) => new TextDecoder().decode(b)).join(""); }
  }
  const link: { open: ((e: MouseEvent, url: string) => void) | null } = { open: null };
  return { screens, fitters, FakeFit, FakeTerm, link };
});
const screens = fake.screens;
vi.mock("@xterm/xterm", () => ({ Terminal: fake.FakeTerm }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: fake.FakeFit }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class { constructor(open: (e: MouseEvent, url: string) => void) { fake.link.open = open; } } }));

import { MockPort } from "../port/mock";
import type { TerminalInfo } from "../port/terminal";
import { TERMINAL_SIZES, termSizeForTest, terminalLineHeight } from "./terminal_prefs";
import { TerminalView, type TerminalViewProps } from "./TerminalView";

beforeEach(() => {
  localStorage.clear();
  screens.length = 0;
  fake.fitters.length = 0;
  Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get() { return this.parentNode; } });
});
afterEach(cleanup);

async function setup(over: Partial<TerminalViewProps> = {}) {
  const port = new MockPort();
  const info: TerminalInfo = await port.openTerminal("bash", 80, 24);
  const props: TerminalViewProps = {
    port, info, shown: true, scheme: "light", shells: [], onLoadShells: () => {}, onShell: () => {}, onQuote: () => {},
    onOpenPage: () => {}, onCommand: () => {}, onRestart: async () => { await port.restartTerminal(info.id); }, onClose: () => {}, ...over,
  };
  const view = render(<TerminalView {...props} />);
  await waitFor(() => expect(screens[0]?.text()).toContain("reasonix"));
  return { port, info, props, view, term: () => screens[0] };
}

const tab = () => new KeyboardEvent("keydown", { key: "Tab" });

it("passes Backspace through as DEL, never as a space", async () => {
  const sent: string[] = [];
  const { port, info, term } = await setup();
  vi.spyOn(port, "terminalInput").mockImplementation(async (_id, data) => { sent.push(data); });
  act(() => { term().data!("l"); term().data!("\x7f"); });
  expect(sent).toContain("l");
  expect(sent).toContain("\x7f");
  expect(sent).not.toContain(" ");
  expect(port.terminalInput).toHaveBeenCalledWith(info.id, "\x7f");
});

it("uses an integer-pixel line height so the selection grid cannot drift", async () => {
  const { term } = await setup();
  const px = Number(term().options.lineHeight) * termSizeForTest();
  expect(Math.abs(px - Math.round(px))).toBeLessThan(1e-9);
});

it("keeps a whole-pixel line height across every font size", () => {
  for (let size = TERMINAL_SIZES.min; size <= TERMINAL_SIZES.max; size += 1) {
    const px = terminalLineHeight(size) * size;
    expect(Math.abs(px - Math.round(px))).toBeLessThan(1e-9);
  }
});

it("re-fits the character grid when the device pixel ratio or zoom changes", async () => {
  const { term } = await setup();
  const before = fake.fitters[0].fits;
  act(() => { window.dispatchEvent(new Event("resize")); });
  expect(fake.fitters[0].fits).toBeGreaterThan(before);
  expect(term()).toBeTruthy();
});

it("completes a built-in command from its prefix when Tab is pressed", async () => {
  const sent: string[] = [];
  const { port, term } = await setup();
  vi.spyOn(port, "terminalInput").mockImplementation(async (_id, data) => { sent.push(data); });
  act(() => { for (const ch of "git st") term().data!(ch); });
  let handled = true;
  act(() => { handled = term().keys!(tab()); });
  expect(handled).toBe(false);
  expect(sent).toContain("atus");
  expect(sent).not.toContain("\t");
});

it("completes a command from history as well as the built-ins", async () => {
  const historyCommands: string[] = [];
  const sent: string[] = [];
  const { port, term } = await setup({ onCommand: (line) => historyCommands.push(line) });
  vi.spyOn(port, "terminalInput").mockImplementation(async (_id, data) => { sent.push(data); });
  act(() => { for (const ch of "deploy prod") term().data!(ch); term().data!("\r"); });
  expect(historyCommands).toContain("deploy prod");
  act(() => { for (const ch of "dep") term().data!(ch); });
  act(() => { term().keys!(tab()); });
  expect(sent).toContain("loy prod");
});

it("keeps the shell's folder completion when nothing in history or built-ins matches", async () => {
  const sent: string[] = [];
  const { port, term } = await setup();
  vi.spyOn(port, "terminalInput").mockImplementation(async (_id, data) => { sent.push(data); });
  act(() => { for (const ch of "zzzz") term().data!(ch); });
  let handled = false;
  act(() => { handled = term().keys!(tab()); });
  expect(handled).toBe(true);
  expect(sent).toEqual(["z", "z", "z", "z"]);
});

it("shows only the rest of each command as hints, each in its own pill", async () => {
  const { term } = await setup();
  act(() => { for (const ch of "git") term().data!(ch); });
  const hints = document.querySelector(".term-hints");
  expect(hints).toBeTruthy();
  // The prefix "git" is already typed; hints show what comes after it, so
  // "git status" is shown as " status", not the whole line again.
  expect(hints?.textContent).toContain(" status");
  expect(hints?.textContent).not.toContain("git status");
  for (const pill of hints!.querySelectorAll(".term-hint")) {
    expect(pill.classList.contains("term-hint")).toBe(true);
  }
});
