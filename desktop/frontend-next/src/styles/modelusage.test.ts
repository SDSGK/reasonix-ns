import { describe, expect, it } from "vitest";
import css from "./modelusage.css?raw";

// A comment is not part of the selector that follows it, so it is taken out
// before the rules are read.
const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");

function rule(selector: string): string {
  for (const m of plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1]!.split(",").some((one) => one.trim() === selector)) return m[2]!;
  }
  return "";
}

// The usage rows are a table of names, and a name that cannot be read whole
// is a name nobody can pick.
describe("the usage pickers", () => {
  it("gives the model name one line of its own, cut with an ellipsis", () => {
    const name = rule(".usage-picker-name");
    expect(name).toMatch(/overflow:\s*hidden/);
    expect(name).toMatch(/text-overflow:\s*ellipsis/);
    expect(name).toMatch(/white-space:\s*nowrap/);
  });

  it("puts the identifier on its own line, where it cannot widen the row", () => {
    const ref = rule(".usage-picker-ref");
    expect(ref).toMatch(/overflow:\s*hidden/);
    expect(ref).toMatch(/text-overflow:\s*ellipsis/);
    expect(ref).toMatch(/white-space:\s*nowrap/);
    expect(ref).not.toMatch(/font-size:\s*[0-9]/);
  });

  it("lets the cell shrink, so the name is cut rather than the row", () => {
    expect(rule(".usage-cell")).toMatch(/min-width:\s*0/);
    expect(rule(".usage-picker-wrap")).toMatch(/min-width:\s*0/);
  });

  it("lets the effort picker take the room that is left beside its label", () => {
    // A picker is a button that keeps the width it was given. On a narrow
    // screen it sits beside the label, and without this it pushes the row
    // wider than the panel it is in.
    const wrap = rule(".usage-effort .usage-picker-wrap");
    expect(wrap).toMatch(/flex:\s*1 1 0/);
    expect(wrap).toMatch(/min-width:\s*0/);
  });

  it("keeps the panel within the width the app's other menus use", () => {
    expect(rule(".usage-menu.portmenu")).toMatch(/max-width:\s*[0-9]+px/);
    expect(rule(".usage-menu.portmenu .mi .ds")).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule(".usage-menu.portmenu .mi .lb")).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("states every size it draws as a token, so the type scale still moves it", () => {
    const sized = [...css.matchAll(/font(?:-size)?\s*:\s*([^;}]+)/g)].map((m) => m[1]!);
    expect(sized.length).toBeGreaterThan(0);
    for (const value of sized) expect(value).not.toMatch(/\b[0-9.]+px\b/);
  });
});
