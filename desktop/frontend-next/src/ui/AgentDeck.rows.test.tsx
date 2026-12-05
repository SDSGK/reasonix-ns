// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "./testkit";
import { AgentDeck } from "./AgentDeck";
import type { Task } from "./panels/Agents";
import type { SubagentRun } from "../port/subagent";

const SHEETS = import.meta.glob("../styles/agentrail*.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const CSS = SHEETS["../styles/agentrail.css"] ?? "";

// The brief a dispatch carries is written in the model's own words, so a title
// runs past what any panel width holds on one line.
const LONG = "q3 交付 vue链接 与路径契约，并把前后端全部字段对齐到同一份清单里";

const task = (over: Partial<Task> = {}): Task => ({
  t: "tool",
  id: "t1",
  running: false,
  children: [],
  tool: {
    id: "call_a",
    name: "task",
    readOnly: false,
    profile: { name: "task" },
    args: JSON.stringify({ prompt: LONG }),
    contextTokens: 47_700_000,
    durationMs: 3_580_000,
  },
  ...over,
});

const run = (over: Partial<SubagentRun> = {}): SubagentRun => ({
  ref: "sa_1",
  name: LONG,
  kind: "task",
  model: "M3.1-F",
  state: "running",
  parentCall: "call_a",
  startedAt: Date.now() - 3_580_000,
  updatedAt: Date.now(),
  tokens: 47_700_000,
  ...over,
});

/** The deck as it stands: the dispatch, and under it the run it opened. */
function rows(): HTMLElement[] {
  render(<AgentDeck tasks={[task()]} runs={[run()]} onOpen={() => {}} onOpenRun={() => {}} />);
  return [...document.querySelectorAll<HTMLElement>(".agent-deck-row")];
}

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return CSS.match(new RegExp(String.raw`(?:^|\n)\s*${escaped}\s*\{([^}]*)\}`))?.[1] ?? "";
}

const cells = (row: HTMLElement) => [...row.children].map((c) => c.className);

afterEach(cleanup);

describe("a deck row's own line", () => {
  it("gives a long title one line, and the whole of it on hover", () => {
    expect([...LONG].length).toBeGreaterThanOrEqual(30);

    const [, sub] = rows();
    const who = sub.querySelector(".agent-deck-who")!;
    expect(who.querySelector("b")!.textContent).toBe(LONG);
    expect(who.getAttribute("title")).toBe(LONG);

    const name = rule(".agent-deck-who > :is(b, span)");
    expect(name, "no rule for the name and its side notes").not.toBe("");
    expect(name).toMatch(/text-overflow:\s*ellipsis/);
    expect(name).toMatch(/white-space:\s*nowrap/);
    expect(name).toMatch(/min-width:\s*0/);
  });

  it("gives the weight and the reading a column each, so neither wraps into the other", () => {
    const [, sub] = rows();
    const tok = sub.querySelector(":scope > .agent-deck-tok")!;
    const state = sub.querySelector(":scope > .agent-deck-state")!;

    expect(tok.textContent).toBe("47.7M tok");
    expect(state.textContent).toContain("59m 40s");
    expect(state.textContent).not.toContain("tok");

    const row = rule(".agent-deck-row");
    expect(row).toMatch(/display:\s*grid/);
    // The name gives way; the weight and the reading each keep a column of
    // their own, so a narrow panel shortens the title instead of folding them.
    expect(row).toMatch(/grid-template-columns:\s*auto\s+minmax\(0,\s*1fr\)\s+auto\s+auto/);
    expect(rule(".agent-deck-who")).toMatch(/min-width:\s*0/);
    expect(rule(".agent-deck-tok")).toMatch(/white-space:\s*nowrap/);
  });

  it("draws a dispatch and the run under it through the same cells", () => {
    const [dispatch, sub] = rows();

    expect(cells(sub)).toEqual(cells(dispatch));
    expect(cells(sub)).toContain("agent-deck-tok");
    expect(cells(sub)).toContain("agent-deck-state");

    for (const row of [dispatch, sub]) {
      const who = row.querySelector(".agent-deck-who")!;
      expect(who.getAttribute("title")).toBe(who.querySelector("b")!.textContent);
    }
  });

  it("says the weight once, in its own column", () => {
    const [dispatch] = rows();
    const said = dispatch.textContent!.match(/tok/g) ?? [];
    expect(said).toHaveLength(1);
    expect(dispatch.querySelector(":scope > .agent-deck-tok")!.textContent).toBe("47.7M tok");
  });
});
