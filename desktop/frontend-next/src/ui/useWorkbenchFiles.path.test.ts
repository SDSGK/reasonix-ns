import { describe, expect, it } from "vitest";
import { relativeInside } from "./useWorkbenchFiles";

// The sidebar opens files by absolute disk path; the kernel's file route only
// accepts paths local to a workspace. This conversion is what keeps a click in
// the rail from ending in "that path is not in this workspace".
describe("sidebar file path for the kernel", () => {
  it("turns a disk path inside the workspace into a relative name", () => {
    expect(relativeInside("/work/proj", "/work/proj/docs/a.md")).toBe("docs/a.md");
    expect(relativeInside("/work/proj/", "/work/proj/Makefile")).toBe("Makefile");
  });

  it("does not claim paths outside the root or ones escaping it", () => {
    expect(relativeInside("/work/proj", "/work/other/a.md")).toBe("");
    expect(relativeInside("/work/proj", "/work/proj/../secret")).toBe("");
    expect(relativeInside("/work/proj", "/work/proj/")).toBe("");
  });

  it("handles Windows drive roots case-insensitively", () => {
    expect(relativeInside("C:\\Work\\Proj", "c:/work/proj/src/a.tsx")).toBe("src/a.tsx");
  });
});
