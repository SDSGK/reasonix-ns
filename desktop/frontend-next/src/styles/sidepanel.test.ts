import { describe, expect, it } from "vitest";

const CSS = import.meta.glob("./sidepanel.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const css = Object.values(CSS)[0];

// The panel folds to a bar and unfolds to the size it was left at. The two
// moves have to happen together — a panel that shrank in width but kept its
// height, or the other way round, reads as two panels rather than one.
describe("the side panel folds and unfolds", () => {
  it("moves its width and its height together", () => {
    const panel = css.match(/\.sidepanel\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(panel, "no .sidepanel rule found; this file matches nothing").not.toBe("");
    expect(panel).toMatch(/transition:\s*width[^;]*,\s*height/);
  });

  it("folds to a bar of its own title rather than to nothing", () => {
    const folded = css.match(/\.sidepanel\[data-collapsed\]\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(folded, "no folded-panel rule found; this file matches nothing").not.toBe("");
    // Both dimensions, and both smaller than the panel they came from.
    expect(folded).toMatch(/width:\s*var\(--side-panel-w-collapsed/);
    expect(folded).toMatch(/height:\s*var\(--side-panel-h-collapsed/);
    const bar = Number(folded.match(/--side-panel-h-collapsed,\s*(\d+)px/)?.[1]);
    expect(bar).toBeGreaterThan(0);
    expect(bar).toBeLessThan(240);
  });

  it("hides the badges that have no room in a bar", () => {
    expect(css).toMatch(/\.sidepanel\[data-collapsed\]\s*>\s*header\s+\.sidebadge\s*\{\s*display:\s*none/);
  });

  it("does not wait for a transition while the corner is being dragged", () => {
    expect(css).toMatch(/\.sidepanel\[data-resizing\]\s*\{\s*transition:\s*none/);
  });

  it("brings the content in with the shared entrance, not one of its own", () => {
    expect(css).toMatch(/\.sidepanel\[data-entering\]\s+\.sidecontent\s*\{\s*animation:\s*m-card/);
    // A keyframe of its own would have to be registered with the boards; the
    // shared one is what a card uses elsewhere.
    expect(css).not.toMatch(/@keyframes\s+sidepanel/);
  });
});
