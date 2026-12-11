import { describe, expect, it } from "vitest";

const CSS = import.meta.glob("./addworkspace.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const css = CSS["./addworkspace.css"]!;

describe("the add-workspace sheet styles", () => {
  it("overrides the icon-only .pickup with a labelled, one-line button", () => {
    const rule = css.match(/\.addws \.pickup \{([\s\S]*?)\}/)?.[1] ?? "";
    expect(rule).toMatch(/display:\s*inline-flex/);
    expect(rule).toMatch(/width:\s*auto/);
    expect(rule).toMatch(/white-space:\s*nowrap/);
  });

  it("styles the display-name input inside the mark row", () => {
    expect(css).toMatch(/\.addws-name input \{[\s\S]*?font:\s*inherit/);
  });
});
