// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { boot, STORAGE, t } from "./index";
import { NOTICE_TEXT } from "./notices";
import { projectWikiInjectionVars } from "./project_wiki_injection";

afterEach(() => { localStorage.setItem(STORAGE, "zh"); boot(); });

// The handover notice renders in the main line of the bar. When the scan
// named no stack, that line must not become the narrative's whole opening
// paragraph - it is a wall of prose where a reader expects one sentence.
describe("the project wiki handover notice", () => {
  for (const language of ["zh", "en"]) {
    it(`names the stack the scan found, in ${language}`, () => {
      localStorage.setItem(STORAGE, language);
      boot();
      const detail = JSON.stringify({ project: "my-app", summary: "a small library", stack: "TypeScript / Vue" });
      const vars = projectWikiInjectionVars(detail);
      expect(vars?.project).toBe("my-app");
      expect(vars?.stack).toBe("TypeScript / Vue");
      expect(t(NOTICE_TEXT.project_wiki_injected, vars)).toContain("my-app");
    });

    it(`says no stack rather than the whole narrative, in ${language}`, () => {
      localStorage.setItem(STORAGE, language);
      boot();
      const summary = "x".repeat(1755);
      const detail = JSON.stringify({ project: "my-app", summary });
      const vars = projectWikiInjectionVars(detail);
      expect(vars?.stack).not.toContain(summary);
      expect(vars?.stack.length).toBeLessThan(40);
      const sentence = t(NOTICE_TEXT.project_wiki_injected, vars);
      expect(sentence).not.toContain(summary);
      expect(sentence.length).toBeLessThan(120);
    });
  }

  it("keeps the sentence whole when neither a stack nor a summary arrives", () => {
    const vars = projectWikiInjectionVars(JSON.stringify({ project: "my-app" }));
    expect(vars?.stack).toBeTruthy();
    expect(vars?.stack).not.toContain("（");
  });

  it("reads nothing out of a detail that is not one", () => {
    expect(projectWikiInjectionVars("not json")).toBeUndefined();
    expect(projectWikiInjectionVars(undefined)).toBeUndefined();
    expect(projectWikiInjectionVars(JSON.stringify({ summary: "no project" }))).toBeUndefined();
  });
});
