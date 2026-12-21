import { describe, expect, it } from "vitest";
import { inheritToolchain, mergeProjects } from "./data";
import type { GalaxyProject, GalaxySettings, Toolchain } from "./types";

function project(id: string, source: GalaxyProject["source"]): GalaxyProject {
  return {
    id,
    source,
    group: "test",
    name: id,
    dir: `/tmp/${id}`,
    type: "web",
    enabled: true,
    runnable: true,
    usage: { count: 0 },
    status: { state: "stopped", listening: false },
  };
}

function settings(overrides: Partial<GalaxySettings> = {}): GalaxySettings {
  return {
    host: "127.0.0.1",
    port: 0,
    folders: [],
    extraProjects: [],
    tomcatHome: "",
    mavenHome: "",
    nodeHome: "",
    jdks: {},
    defaultJdk: "jdk17",
    defaultVmArgs: "",
    defaultXmx: "",
    defaultXms: "",
    defaultBuildArgs: "",
    startWaitMs: 0,
    stopTimeoutMs: 0,
    ...overrides,
  };
}

const detected: Toolchain = {
  javaHome: "/detected/jdk17",
  mavenHome: "/detected/maven",
  nodeBin: "/detected/node",
  tomcatHome: "/detected/tomcat",
  jdks: { jdk17: "/detected/jdk17", jdk8: "/detected/jdk8" },
};

describe("mergeProjects", () => {
  it("groups console projects first, keeping each group's order", () => {
    const result = mergeProjects(
      [project("c1", "console"), project("c2", "console")],
      [project("w1", "workspace"), project("w2", "workspace")],
    );
    expect(result.map((p) => p.id)).toEqual(["c1", "c2", "w1", "w2"]);
  });

  it("sorts mis-sourced inputs into their proper group", () => {
    const result = mergeProjects(
      [project("w1", "workspace"), project("c1", "console")],
      [project("c2", "console")],
    );
    expect(result.map((p) => p.id)).toEqual(["c1", "c2", "w1"]);
  });

  it("deduplicates by id, first occurrence wins", () => {
    const consoleStar = project("same", "console");
    const result = mergeProjects([consoleStar], [project("same", "workspace")]);
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(consoleStar);
    expect(mergeProjects([consoleStar, consoleStar], [])).toHaveLength(1);
  });
});

describe("inheritToolchain", () => {
  it("fills empty fields from the detected toolchain", () => {
    const result = inheritToolchain(detected, settings());
    expect(result.mavenHome).toBe("/detected/maven");
    expect(result.nodeHome).toBe("/detected/node");
    expect(result.tomcatHome).toBe("/detected/tomcat");
    expect(result.jdks).toEqual({ jdk17: "/detected/jdk17", jdk8: "/detected/jdk8" });
  });

  it("never overwrites values the user already set", () => {
    const current = settings({
      mavenHome: "/mine/maven",
      nodeHome: "/mine/node",
      tomcatHome: "/mine/tomcat",
      jdks: { jdk17: "/mine/jdk17", jdk11: "/mine/jdk11" },
    });
    const result = inheritToolchain(detected, current);
    expect(result.mavenHome).toBe("/mine/maven");
    expect(result.nodeHome).toBe("/mine/node");
    expect(result.tomcatHome).toBe("/mine/tomcat");
    expect(result.jdks).toEqual({ jdk17: "/mine/jdk17", jdk11: "/mine/jdk11", jdk8: "/detected/jdk8" });
  });

  it("does not mutate the current settings", () => {
    const current = settings();
    inheritToolchain(detected, current);
    expect(current.jdks).toEqual({});
    expect(current.mavenHome).toBe("");
  });
});
