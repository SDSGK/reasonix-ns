import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const css = readFileSync(fileURLToPath(new URL("./sessrow-motion.css", import.meta.url)), "utf8");

describe("sidebar conversation rows carry the four phase animations", () => {
  it("animates the running row with a moving border on data-run", () => {
    expect(css).toMatch(/\.sessrow\[data-run="running"\]::before/);
    expect(css).toMatch(/animation:\s*sessrow-border-spin/);
  });

  it("paints the needs-an-answer row with the same border plus one crossing bar", () => {
    expect(css).toMatch(/\.sessrow\[data-outcome="awaiting"\]::before/);
    expect(css).toMatch(/\.sessrow\[data-outcome="awaiting"\]::after/);
    expect(css).toMatch(/linear-gradient\(135deg/);
    expect(css).not.toMatch(/repeating-linear-gradient/);
    expect(css).toMatch(/color-mix\(in srgb,\s*var\(--warn\)\s*18%/);
  });

  it("moves a single bar for one second then rests for one second, without hurry", () => {
    expect(css).toMatch(/animation:\s*sessrow-grid-slide\s+2s\b/);
    const grid = css.slice(css.indexOf("@keyframes sessrow-grid-slide"));
    expect(grid).toMatch(/0%\s*\{\s*background-position:\s*0%\s+0/);
    expect(grid).toMatch(/50%,\s*100%\s*\{\s*background-position:\s*100%\s+0/);
    // The moving border was 1.8s and felt frantic; it now takes 3s.
    expect(css).toMatch(/animation:\s*sessrow-border-spin\s+3s\b/);
  });

  it("washes a failed row soft red with a crossing bar, and a completed row green", () => {
    expect(css).toMatch(/\.sessrow\[data-outcome="failed"\]/);
    // No more solid saturated red — the failed row is now a soft wash with motion.
    expect(css).not.toMatch(/background:\s*var\(--err\)\s*;/);
    expect(css).toMatch(/color-mix\(in srgb,\s*var\(--err\)\s*18%/);
    expect(css).toMatch(/\.sessrow\[data-outcome="failed"\]::after/);
    expect(css).toMatch(/animation:\s*sessrow-grid-slide/);
    expect(css).toMatch(/\.sessrow\[data-outcome="completed"\]::after/);
    expect(css).toMatch(/color-mix\(in srgb,\s*var\(--ok\)\s*24%/);
  });

  it("turns the current row's lead dot into a rounded green triangle that nudges", () => {
    expect(css).toMatch(/\.sessrow\[data-on\]\s*\.ds-lead\s*\.ds-dot/);
    // Rounded corners via an SVG mask with stroke-linejoin:round, not a hard
    // CSS border triangle; the green still comes from the ok token.
    expect(css).toMatch(/data:image\/svg\+xml/);
    expect(css).toMatch(/stroke-linejoin='round'/);
    expect(css).toMatch(/background:\s*var\(--ok\)/);
    expect(css).toMatch(/mask:\s*var\(--sessrow-current-tri\)/);
    expect(css).toMatch(/animation:\s*sessrow-current-nudge\s+2\.6s\b/);
    const nudge = css.slice(css.indexOf("@keyframes sessrow-current-nudge"));
    expect(nudge).toMatch(/translateX\(-2px\)/);
    expect(nudge).toMatch(/translateX\(2px\)/);
  });

  it("degrades to static highlights when motion is reduced", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/animation:\s*none/);
  });

  it("is registered in the stylesheet entry", () => {
    const legacy = readFileSync(fileURLToPath(new URL("./legacy.css", import.meta.url)), "utf8");
    expect(legacy).toMatch(/@import "\.\/sessrow-motion\.css"/);
  });
});
