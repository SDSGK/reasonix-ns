// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { quickCommands, newQuickCommandId, type QuickCommand } from "./projectQuickCommands";

beforeEach(() => {
  localStorage.clear();
  for (const root of Object.keys(quickCommands.all())) quickCommands.save(root, []);
});
afterEach(() => localStorage.clear());

const cmd = (name: string): QuickCommand => ({
  id: newQuickCommandId(), name, terminalId: "",
  steps: [{ id: "s1", command: "npm run dev", timeoutMs: 8000, onTimeout: "stop" }],
});

describe("the project quick-command store", () => {
  it("keeps commands per workspace root, so projects do not share them", () => {
    const a = cmd("start A");
    quickCommands.save("/proj/a", [a]);
    quickCommands.save("/proj/b", [cmd("start B")]);
    expect(quickCommands.of("/proj/a").map((c) => c.name)).toEqual(["start A"]);
    expect(quickCommands.of("/proj/b").map((c) => c.name)).toEqual(["start B"]);
    expect(quickCommands.of("/proj/c")).toEqual([]);
  });

  it("survives a re-read from localStorage", () => {
    const a = cmd("publish");
    a.steps[0].waitPort = 5173;
    quickCommands.save("/proj", [a]);
    expect(quickCommands.all()["/proj"]).toEqual([a]);
  });

  it("returns a stable empty array so subscribers do not loop", () => {
    expect(quickCommands.of("/none")).toBe(quickCommands.of("/none"));
  });

  it("notifies subscribers on save", () => {
    let hits = 0;
    const stop = quickCommands.subscribe(() => { hits += 1; });
    quickCommands.save("/proj", [cmd("x")]);
    expect(hits).toBe(1);
    stop();
  });

  it("replaces the whole table from a server sync and notifies subscribers", () => {
    quickCommands.save("/proj/a", [cmd("local")]);
    let hits = 0;
    const stop = quickCommands.subscribe(() => { hits += 1; });
    quickCommands.replaceAll({ "/proj/a": [cmd("from model")], "/proj/b": "garbage" });
    stop();
    expect(quickCommands.of("/proj/a").map((c) => c.name)).toEqual(["from model"]);
    expect(quickCommands.of("/proj/b")).toEqual([]);
    expect(hits).toBe(1);
  });
});
