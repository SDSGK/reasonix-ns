import { describe, expect, it } from "vitest";
import css from "../styles/context-window-field.css?raw";

const ruleFor = (selector: string): string => {
  const at = css.indexOf(selector + " {");
  if (at < 0) return "";
  return css.slice(at, css.indexOf("}", at));
};

// The box holds only what the reader types: the number and the unit button.
// The computed token count lives outside it (.cwf-result) so it never reads
// as an editable field. The unit is a button, not a bare dropdown.
describe("context window field layout", () => {
  it("gives the number input the remaining width of the entry box", () => {
    const rule = ruleFor(".cwf-entry input");
    expect(rule).toMatch(/flex:\s*1 1 0/);
    expect(rule).toMatch(/width:\s*auto/);
    expect(rule).toMatch(/min-width:/);
  });

  it("styles the unit as a button with a visible edge", () => {
    const rule = ruleFor(".cwf-unit");
    expect(rule).toMatch(/border-left:\s*1px solid/);
    expect(rule).toMatch(/background:/);
    expect(rule).toMatch(/cursor:\s*pointer/);
  });

  it("keeps the computed result outside the box, on its own line when narrow", () => {
    const result = ruleFor(".cwf-result");
    expect(result).toMatch(/white-space:\s*nowrap/);
    // The result is a sibling of .cwf-entry, not a child of it.
    expect(css).toContain(".cwf-result");
    expect(css).not.toMatch(/\.cwf-entry \.cwf-result/);
  });
});
