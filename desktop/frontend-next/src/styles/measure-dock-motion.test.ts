import { expect, it } from "vitest";

const SHEETS = import.meta.glob("./*.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const dock = SHEETS["./dock.css"];
const studio = SHEETS["./studio.css"];
const legacy = SHEETS["./legacy.css"];

it("snaps the dock open instead of tweening the column that holds the prose", () => {
  // A tweened --dock-w reflows the text on every frame, which reads as a
  // zoom/re-render. The dock now snaps, so the reading column narrows once.
  expect(dock).toMatch(/\.pane:has\(> \.pbody\[data-dock\]\) \{ --dock-w: var\(--dock-open\) \}/);
  expect(dock).not.toMatch(/transition:\s*--dock-w/);
});

it("carries no width compensation or pan on the full-all prose", () => {
  // The old pan (width: calc(100% + dock) + translateX) is gone: prose simply
  // narrows with its grid, wrapping differently rather than animating.
  expect(studio).not.toMatch(/width: calc\(100% \+ var\(--dock-w\)/);
  expect(studio).not.toMatch(/translateX\(calc\(var\(--dock-w\) \* -1\)\)/);
  expect(studio).toMatch(/:root \.pane:has\(> \.pbody\[data-dock\]\) \{ transition: none \}/);
  expect(legacy.indexOf('"./dock.css"')).toBeLessThan(legacy.indexOf('"./studio.css"'));
});

it("gives the whole workbench to the tree until a file or change is open", () => {
  expect(studio).toMatch(/\.workbench-body\[data-files-only\] \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  expect(studio).toMatch(/\.workbench-body\[data-files-only\] \.workbench-canvas \{ display: none; \}/);
});