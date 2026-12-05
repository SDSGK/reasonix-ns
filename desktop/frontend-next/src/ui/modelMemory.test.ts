// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { MODEL_MEMORY_KEY, modelMemoryKey, projectScope, readRememberedModel, rememberModel } from "./modelMemory";

afterEach(() => localStorage.clear());

describe("the model a browser remembers", () => {
  it("keeps a reading of its own for each project", () => {
    rememberModel("/w", "alpha/second");
    rememberModel("/other", "beta/third");
    expect(readRememberedModel("/w")).toEqual({ ref: "alpha/second", scope: "project" });
    expect(readRememberedModel("/other")).toEqual({ ref: "beta/third", scope: "project" });
  });

  it("falls back to the machine-wide reading for a project with none of its own", () => {
    localStorage.setItem(MODEL_MEMORY_KEY, "gamma/fourth");
    expect(readRememberedModel("/w")).toEqual({ ref: "gamma/fourth", scope: "global" });
  });

  it("prefers the project's own reading over the machine-wide one", () => {
    localStorage.setItem(MODEL_MEMORY_KEY, "gamma/fourth");
    localStorage.setItem(modelMemoryKey("/w"), "alpha/second");
    expect(readRememberedModel("/w")).toEqual({ ref: "alpha/second", scope: "project" });
  });

  it("remembers nothing when neither reading holds a model", () => {
    expect(readRememberedModel("/w")).toBeNull();
    expect(readRememberedModel()).toBeNull();
  });

  it("writes the machine-wide reading along with the project's own", () => {
    rememberModel("/w", "alpha/second");
    expect(localStorage.getItem(modelMemoryKey("/w"))).toBe("alpha/second");
    expect(localStorage.getItem(MODEL_MEMORY_KEY)).toBe("alpha/second");
  });

  it("keeps one reading when there is no project to file it under", () => {
    rememberModel("", "delta/fifth");
    expect(localStorage.getItem(MODEL_MEMORY_KEY)).toBe("delta/fifth");
    expect(localStorage.getItem(modelMemoryKey(""))).toBe("delta/fifth");
  });

  it("remembers no model without one", () => {
    rememberModel("/w", "   ");
    expect(readRememberedModel("/w")).toBeNull();
    expect(localStorage.getItem(MODEL_MEMORY_KEY)).toBeNull();
  });

  it("keeps the last turn's model rather than the first one", () => {
    rememberModel("/w", "alpha/second");
    rememberModel("/w", "beta/third");
    expect(readRememberedModel("/w")).toEqual({ ref: "beta/third", scope: "project" });
  });
});

describe("the project a reading belongs to", () => {
  it("is one folder however it is spelled", () => {
    expect(projectScope("/w/")).toBe("/w");
    expect(projectScope("  /w  ")).toBe("/w");
    expect(projectScope("/")).toBe("/");
  });

  it("is empty when there is no folder", () => {
    expect(projectScope("")).toBe("");
    expect(projectScope(undefined)).toBe("");
  });
});
