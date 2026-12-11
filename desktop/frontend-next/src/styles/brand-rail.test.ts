import { describe, expect, it } from "vitest";

const STUDIO = import.meta.glob("./studio.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const SIDEBAR = import.meta.glob("../design/sidebar.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const studio = STUDIO["./studio.css"]!;
const sidebar = SIDEBAR["../design/sidebar.css"]!;

describe("the sidebar wordmark", () => {
  it("is no longer pinned to the title-bar row", () => {
    // The brand block is free of chrome height in both the shell and the
    // platform overrides, so it can grow beyond the 51px lights row.
    expect(studio).not.toMatch(/\.studio-brand\s*\{[^}]*height:\s*var\(--chrome-h\)/s);
    expect(sidebar).not.toMatch(/darwin"\][^\n]*\.studio-brand\s*\{[^}]*height:\s*var\(--chrome-h\)/s);
  });

  it("is larger than the old 90x24 so it can be seen in the content column", () => {
    // Several rules define the wordmark; the last one wins in the cascade.
    const rules = [...studio.matchAll(/\.studio-brand-logo\s*\{([\s\S]*?)\}/g)]
      .map((m) => m[1]!).filter((body) => /width:\s*\d+px/.test(body));
    const rule = rules[rules.length - 1] ?? "";
    const width = Number(rule.match(/width:\s*(\d+)px/)?.[1] ?? 0);
    const height = Number(rule.match(/height:\s*(\d+)px/)?.[1] ?? 0);
    expect(width).toBeGreaterThan(90);
    expect(height).toBeGreaterThan(24);
  });

  it("has an entrance animation that is disabled under reduced motion", () => {
    expect(studio).toMatch(/@keyframes studio-brand-settle/);
    expect(studio).toMatch(/\.studio-brand-lockup\s*\{[^}]*animation:\s*studio-brand-settle/s);
    const reduced = studio.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\}/g)?.join("") ?? "";
    expect(reduced).toMatch(/\.studio-brand-lockup\s*\{\s*animation:\s*none/);
  });
});
