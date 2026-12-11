import { describe, expect, it } from "vitest";
import { withWorkbenchOpen, workbenchIsOpen, type WorkbenchOpen } from "./showview";

describe("per-window workbench state", () => {
  it("opens one pane without opening another", () => {
    const opened = withWorkbenchOpen({}, "a", true);
    expect(workbenchIsOpen(opened, "a")).toBe(true);
    expect(workbenchIsOpen(opened, "b")).toBe(false);
  });

  it("remembers each pane's choice independently", () => {
    const opened = withWorkbenchOpen(withWorkbenchOpen({}, "a", true), "b", true);
    const closed = withWorkbenchOpen(opened, "a", false);
    expect(workbenchIsOpen(closed, "a")).toBe(false);
    expect(workbenchIsOpen(closed, "b")).toBe(true);
  });

  it("keeps the same record when nothing changes", () => {
    const state: WorkbenchOpen = { a: true };
    expect(withWorkbenchOpen(state, "a", true)).toBe(state);
    expect(withWorkbenchOpen(state, "b", false)).toBe(state);
  });
});
