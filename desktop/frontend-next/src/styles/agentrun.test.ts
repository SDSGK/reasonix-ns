import { describe, expect, it } from "vitest";
import css from "./agentrun.css?raw";

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return css.match(new RegExp(String.raw`(?:^|\n)\s*${escaped}\s*\{([^}]*)\}`))?.[1] ?? "";
}

// A sub-agent's name can be longer than the panel. The header keeps the name
// on one line, and the model, the state and the stop button drop to a second
// row rather than squeezing the name into nothing.
describe("the sub-agent panel's header", () => {
  it("keeps a long name on one line", () => {
    const who = rule(".agentrun-hd .who");
    expect(who).toMatch(/min-width:\s*0/);
    expect(who).toMatch(/overflow:\s*hidden/);
    expect(who).toMatch(/text-overflow:\s*ellipsis/);
    expect(who).toMatch(/white-space:\s*nowrap/);
    expect(who).toMatch(/max-width:\s*100%/);
  });

  it("lets the model, the state and the stop button drop to a second row", () => {
    expect(rule(".agentrun-hd")).toMatch(/flex-wrap:\s*wrap/);
    expect(rule(".agentrun-hd .model")).toMatch(/flex:\s*none/);
    expect(rule(".agentrun-hd .rt")).toMatch(/flex:\s*none/);
    expect(rule(".agentrun-hd .agentrun-stop")).toMatch(/flex:\s*none/);
  });
});

// The note under the transcript says what state the run is in. A run that
// still works has nothing to say there, so only the way back is left.
describe("the sub-agent panel's note", () => {
  it("is a row whose button sits at its right end", () => {
    const note = rule(".agentrun-note");
    expect(note).toMatch(/display:\s*flex/);
    expect(note).toMatch(/justify-content:\s*flex-end/);
  });

  it("holds the state it does say at its left end", () => {
    expect(rule(".agentrun-note-text")).toMatch(/margin-right:\s*auto/);
  });
});
