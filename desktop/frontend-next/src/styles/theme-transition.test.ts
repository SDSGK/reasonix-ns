import { describe, expect, it } from "vitest";
import css from "./theme-transition.css?raw";

describe("the light/dark circular reveal", () => {
  it("lifts the whole page to a root snapshot only while revealing", () => {
    // The app normally disables the root snapshot so named panes can animate
    // alone. The reveal needs the whole page as one frame, and every named
    // surface has to step aside during it.
    expect(css).toMatch(/:root\[data-theme-reveal\]\s*\{\s*view-transition-name:\s*root/);
    const aside = css.match(/:root\[data-theme-reveal\]\s*:is\(([^)]*)\)\s*\{\s*view-transition-name:\s*none/);
    expect(aside).not.toBeNull();
    expect(aside![1]).toMatch(/\.pane\b/);
    expect(aside![1]).toMatch(/\.prefs\b/);
    expect(aside![1]).toMatch(/\.cpv\b/);
  });

  it("lets the clip-path circle drive the new snapshot with no default cross-fade", () => {
    // The animation:none must be scoped to the reveal mark, or it would also
    // strip the root cross-fade from the pane/prefs view transitions.
    expect(css).toMatch(/:root\[data-theme-reveal\]::view-transition-old\(root\),[\s\S]*?::view-transition-new\(root\)\s*\{\s*animation:\s*none/);
    expect(css).not.toMatch(/(?:^|\n)::view-transition-old\(root\)/);
    expect(css).toMatch(/:root\[data-theme-reveal\]::view-transition-old\(root\)\s*\{\s*z-index:\s*1/);
    expect(css).toMatch(/:root\[data-theme-reveal\]::view-transition-new\(root\)\s*\{\s*z-index:\s*2/);
  });

  it("keeps a plain colour crossfade as the fallback", () => {
    const marked = css.match(/:root\[data-theme-switching\][^{]*\{([^}]*)\}/);
    expect(marked).not.toBeNull();
    const body = marked![1];
    expect(body).toMatch(/background-color var\(--t-panel\) var\(--ease\)/);
    expect(body).toMatch(/color var\(--t-panel\) var\(--ease\)/);
    expect(body).toMatch(/border-color var\(--t-panel\) var\(--ease\)/);
    // body is the biggest --page block, so it must be in the selector.
    const selector = css.match(/:root\[data-theme-switching\]\s*:is\(([^)]*)\)/)![1];
    expect(selector).toMatch(/\bbody\b/);
    // The sheet wins by specificity, never !important (repolint budget).
    expect(body).not.toMatch(/!important/);
  });

  it("turns the fallback crossfade off under reduced effects", () => {
    expect(css).toMatch(/:root\[data-theme-switching\]\[data-effects="reduced"\]/);
    const reduced = css.match(/:root\[data-theme-switching\]\[data-effects="reduced"\][^{]*\{([^}]*)\}/);
    expect(reduced![1]).toMatch(/transition:\s*none/);
  });
});
