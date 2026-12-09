import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { toolBlurb } from "./toolBlurbs";

// The backend says which tools the settings page can list, in one file it also
// reads. The blurbs are the interface's own wording for those tools, so the two
// have to be read from the same list: a tool the backend added without a line
// here would show the model-facing description instead, and a line here for a
// tool the backend removed would name something the user cannot turn off.
const list = new URL("../../../../internal/contract/tool/settings_tools.json", import.meta.url);
const blurbs = new URL("./toolBlurbs.ts", import.meta.url);

const settingsTools: string[] = JSON.parse(readFileSync(list, "utf8")).tools;
const blurbNames = [...readFileSync(blurbs, "utf8").matchAll(/case "([a-z_0-9]+)":/g)].map((m) => m[1]);

describe("the tool blurbs", () => {
  it("cover every tool the settings page can list, so the list never shows model-facing English", () => {
    expect(settingsTools.length).toBeGreaterThan(20);
    expect(settingsTools.filter((name) => toolBlurb(name) === undefined)).toEqual([]);
  });

  it("name no tool the backend does not list, so the table cannot drift a second way", () => {
    expect(blurbNames.filter((name) => !settingsTools.includes(name))).toEqual([]);
  });
});
