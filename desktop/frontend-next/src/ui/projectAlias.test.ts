// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectAliases, resetProjectAlias, setProjectAlias } from "./projectAlias";

beforeEach(() => {
  localStorage.clear();
  // Drop every alias the singleton may still be holding from a prior case.
  for (const root of Object.keys(projectAliases.all())) resetProjectAlias(root);
});

afterEach(() => {
  localStorage.clear();
});

describe("the project alias store", () => {
  it("sets an alias and reads it back by root", () => {
    setProjectAlias("/srv/project", "主项目");
    expect(projectAliases.read("/srv/project")).toBe("主项目");
    expect(projectAliases.all()).toEqual({ "/srv/project": "主项目" });
  });

  it("trims blanks and treats an empty alias as a reset", () => {
    setProjectAlias("/a", "  别名  ");
    expect(projectAliases.read("/a")).toBe("别名");
    setProjectAlias("/a", "   ");
    expect(projectAliases.read("/a")).toBeUndefined();
  });

  it("keeps one project's alias independent of another", () => {
    setProjectAlias("/a", "甲");
    setProjectAlias("/b", "乙");
    expect(projectAliases.all()).toEqual({ "/a": "甲", "/b": "乙" });
    resetProjectAlias("/a");
    expect(projectAliases.all()).toEqual({ "/b": "乙" });
  });

  it("notifies subscribers when an alias changes", () => {
    const seen = vi.fn();
    const stop = projectAliases.subscribe(seen);
    setProjectAlias("/a", "甲");
    resetProjectAlias("/a");
    expect(seen).toHaveBeenCalledTimes(2);
    stop();
  });

  it("round-trips through storage and survives a corrupt value", () => {
    setProjectAlias("/a", "甲");
    expect(JSON.parse(localStorage.getItem("rx-project-aliases") ?? "{}")).toEqual({ "/a": "甲" });
    localStorage.setItem("rx-project-aliases", "{ not json");
    expect(projectAliases.all()).toEqual({});
  });
});
