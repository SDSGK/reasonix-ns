import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const path = fileURLToPath(new URL("./wstree.css", import.meta.url));
const CSS = existsSync(path) ? readFileSync(path, "utf8") : "";

describe("the workspace tree's own stylesheet", () => {
  it("draws a line on the edge a dropped project will land on", () => {
    expect(CSS).toMatch(/\[data-drop="before"\]/);
    expect(CSS).toMatch(/\[data-drop="after"\]/);
    const before = CSS.match(/\[data-drop="before"\]\s*::before\s*\{([^}]*)\}/)?.[1] ?? "";
    const after = CSS.match(/\[data-drop="after"\]\s*::after\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(before).not.toBe("");
    expect(after).not.toBe("");
    expect(before).toMatch(/top:/);
    expect(after).toMatch(/bottom:/);
  });

  it("gives that line the accent colour and a little light around it", () => {
    const shared = CSS.match(/\[data-drop="before"\][^{]*\{([^}]*)\}/)?.[1] ?? "";
    expect(shared).toMatch(/height:\s*2px/);
    expect(shared).toMatch(/var\(--accent\)/);
    expect(shared).toMatch(/box-shadow:/);
  });

  it("dims the project that is being dragged", () => {
    expect(CSS).toMatch(/\[data-dragging\][^{]*\{[^}]*opacity:\s*\.5/);
  });

  it("folds the children by height rather than taking them out of the page", () => {
    expect(CSS).toMatch(/\.ws-children\s*\{[^}]*grid-template-rows:\s*0fr/);
    expect(CSS).toMatch(/\.ws-children\[data-open\]\s*\{[^}]*grid-template-rows:\s*1fr/);
    expect(CSS).toMatch(/\.ws-children\s*>\s*\*\s*\{[^}]*overflow:\s*hidden/);
    expect(CSS).toMatch(/\.ws-children\s*\{[^}]*transition:[^;}]*grid-template-rows/);
  });

  it("takes the motion away from a reader who asked for none", () => {
    expect(CSS).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    expect(CSS).toMatch(/prefers-reduced-motion: reduce[\s\S]*?transition:\s*none/);
  });

  it("turns the project's arrow as its branch opens", () => {
    expect(CSS).toMatch(/@property\s+--ws-chev-turn\s*\{[^}]*syntax:\s*"<angle>"[^}]*inherits:\s*true/);
    expect(CSS).toMatch(/transition:\s*--ws-chev-turn/);
    expect(CSS).toMatch(/rotate\(var\(--ws-chev-turn\)/);
  });
});
