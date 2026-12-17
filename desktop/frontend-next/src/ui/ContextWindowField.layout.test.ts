import { describe, expect, it } from "vitest";
import css from "../styles/context-window-field.css?raw";

const ruleFor = (selector: string): string => {
  const at = css.indexOf(selector + " {");
  if (at < 0) return "";
  return css.slice(at, css.indexOf("}", at));
};

// The field is three parts in one box. The global .unit-field rule gives every
// input width:100%, which starves the unit select and hides the token preview —
// the number becomes impossible to type. Each part needs an explicit share.
describe("context window field layout", () => {
  it("gives the number input the remaining width instead of a full width", () => {
    const rule = ruleFor(".unit-field.context-window-field input");
    expect(rule).toMatch(/flex:\s*1 1 0/);
    expect(rule).toMatch(/width:\s*auto/);
    expect(rule).toMatch(/min-width:/);
  });

  it("keeps the unit select narrow so it cannot swallow the input", () => {
    const rule = ruleFor(".unit-field.context-window-field select");
    expect(rule).toMatch(/flex:\s*0 0 \d+px/);
    expect(rule).toMatch(/width:\s*\d+px/);
  });

  it("never wraps the token preview", () => {
    const rule = ruleFor(".unit-field.context-window-field > i");
    expect(rule).toMatch(/white-space:\s*nowrap/);
  });
});
