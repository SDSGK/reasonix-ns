import { describe, expect, it } from "vitest";
import css from "../styles/terminal-input.css?raw";
import terminalCss from "../design/terminal.css?raw";
import { hintTail, linkHoverAt } from "./terminal_prefs";

describe("what a terminal hint shows", () => {
  it("is only the part still to type, not the whole command", () => {
    expect(hintTail("npm", "npm run dev")).toBe(" run dev");
    expect(hintTail("git", "git status")).toBe(" status");
    expect(hintTail("g", "git")).toBe("it");
  });

  it("draws each candidate as its own separated pill", () => {
    const gap = css.match(/\.term-hints\s*\{([^}]*)\}/)![1];
    expect(gap).toMatch(/gap:\s*6px 14px/);
    const pill = css.match(/\.term-hint\s*\{([^}]*)\}/)![1];
    expect(pill).toMatch(/white-space:\s*pre/);
    expect(pill).toMatch(/padding:/);
    expect(pill).toMatch(/border-radius:\s*var\(--r-pill/);
  });
});

describe("the link hover band", () => {
  // A link on the second row, 20px cells, screen starting at y=100.
  const top = 100, height = 20, start = 2, end = 2;
  it("is active on the glyph's row and not the row above it", () => {
    expect(linkHoverAt(125, top, start, end, height)).toBe(true); // middle of row 2
    expect(linkHoverAt(105, top, start, end, height)).toBe(false); // row 1: the early hand
    expect(linkHoverAt(101, top, start, end, height)).toBe(false);
    expect(linkHoverAt(140, top, start, end, height)).toBe(false); // row 3, below
  });

  it("includes the top edge but not the bottom edge of the row", () => {
    expect(linkHoverAt(120, top, start, end, height)).toBe(true);
    expect(linkHoverAt(139.9, top, start, end, height)).toBe(true);
    expect(linkHoverAt(140, top, start, end, height)).toBe(false);
  });

  it("spans multiple rows for a wrapped link", () => {
    expect(linkHoverAt(105, top, 1, 2, height)).toBe(true);
    expect(linkHoverAt(125, top, 1, 2, height)).toBe(true);
    expect(linkHoverAt(145, top, 1, 2, height)).toBe(false);
  });

  it("drops xterm's early hand cursor when the guard marks an off-band pointer", () => {
    expect(terminalCss).toMatch(/term-screen\[data-link-hover="false"\][\s\S]*cursor:\s*text/);
  });
});
