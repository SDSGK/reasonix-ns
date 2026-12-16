// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

// The prompt is assembled on the front end, so both languages can be driven in
// one process. The rest of i18n stays real: only the interface language is
// swapped, the way boot would fix it before the first paint.
const held = vi.hoisted(() => ({ lang: "zh" as "zh" | "en" }));
vi.mock("../i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../i18n")>();
  return { ...actual, current: () => held.lang };
});

import { wikiSessionPrompt } from "./wikiSession";

describe("the project wiki prompt language", () => {
  it("asks for Chinese when the interface is Chinese", () => {
    held.lang = "zh";
    const prompt = wikiSessionPrompt("/projects/demo");
    expect(prompt).toContain("Simplified Chinese");
    expect(prompt).toContain("中文");
  });

  it("asks for English when the interface is English", () => {
    held.lang = "en";
    const prompt = wikiSessionPrompt("/projects/demo");
    expect(prompt).toContain("Write the wiki in English");
    expect(prompt).not.toContain("中文");
  });

  it("reads the language when asked, not when the module was loaded", () => {
    held.lang = "zh";
    const zh = wikiSessionPrompt("/projects/demo");
    held.lang = "en";
    const en = wikiSessionPrompt("/projects/demo");
    expect(zh).not.toBe(en);
  });

  it("keeps the file instructions in both languages", () => {
    held.lang = "en";
    expect(wikiSessionPrompt("/projects/demo")).toContain(".reasonix/wiki.md");
    held.lang = "zh";
    expect(wikiSessionPrompt("/projects/demo")).toContain(".reasonix/wiki.json");
  });
});
