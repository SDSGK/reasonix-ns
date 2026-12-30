import { describe, expect, it } from "vitest";
import { matchGalaxyProject, pinyinForms } from "./galaxy-search";
import type { GalaxyProject } from "./types";

const project = {
  id: "yzt", name: "yzt-ui", dir: "/Users/me/work/易栈听",
  group: "demo", port: 5173, type: "frontend",
} as GalaxyProject;

describe("galaxy search matching", () => {
  it("derives full pinyin and initials from Chinese aliases", () => {
    expect(pinyinForms("易栈听")).toContain("yizhanting");
    expect(pinyinForms("易栈听")).toContain("yzt");
  });

  it("matches Chinese alias, alias pinyin, initials and path", () => {
    const alias = "易栈听";
    expect(matchGalaxyProject(project, "易栈", alias)).toBe(true);
    expect(matchGalaxyProject(project, "yizhanting", alias)).toBe(true);
    expect(matchGalaxyProject(project, "yzt", alias)).toBe(true);
    expect(matchGalaxyProject(project, "work/易栈听", alias)).toBe(true);
    expect(matchGalaxyProject(project, "5173", alias)).toBe(true);
    expect(matchGalaxyProject(project, "unrelated", alias)).toBe(false);
  });
});
