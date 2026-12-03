import { describe, expect, it } from "vitest";
import composer from "./composer.css?raw";

const rule = (selector: string): string => {
  const at = composer.lastIndexOf("\n" + selector + " {");
  return at < 0 ? "" : composer.slice(at, composer.indexOf("}", at));
};

describe("the composer's model pill in a narrow conversation", () => {
  it("lets the model name give way, so the divider and level never spill out of the pill onto the send button", () => {
    const nm = rule(".compose .model-picker .nm");
    expect(nm).toMatch(/flex:\s*0 1 auto/);
    expect(nm).toMatch(/min-width:\s*0/);
    expect(nm).toMatch(/overflow:\s*hidden/);
    expect(nm).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("keeps the pill as wide as the capped control allows, never wider than it", () => {
    expect(rule(".compose .studio-model-control")).toMatch(/min-width:\s*0/);
  });

  it("keeps everything but the name at its own size, and gives a narrow conversation room for the whole pill", () => {
    expect(rule(".compose .model-picker > :not(.nm)")).toMatch(/flex:\s*none/);
    expect(composer).toMatch(/@container conversation \(max-width: 720px\)\s*\{\s*\.compose \.studio-model-control \{ max-width: clamp\(84px, 40cqw, 220px\)/);
  });
});

describe("the composer's tool row", () => {
  // The two that work on what is being written stand just left of the model
  // that would answer them. The order is what puts them there; the free space
  // of the row is taken by the first of the two, so the model keeps the
  // right-hand end and the two sit against it.
  it("puts the side question and the rewrite just left of the model picker", () => {
    expect(rule(':root:not([data-fold~="phone"]) .compose .turntools > .studio-sideask')).toMatch(/order:\s*5/);
    expect(rule(':root:not([data-fold~="phone"]) .compose .turntools > .studio-refine')).toMatch(/order:\s*5/);
  });

  it("leaves the free space of the row to them, not to the model", () => {
    expect(rule(".compose .studio-model-group")).not.toMatch(/margin-left:\s*auto/);
    expect(rule(':root:not([data-fold~="phone"]) .compose .turntools > .studio-sideask')).toMatch(/margin-left:\s*auto/);
  });

  // Without a side question to take it, the rewrite takes the space itself.
  it("gives the space to the rewrite when there is no side question", () => {
    expect(rule(':root:not([data-fold~="phone"]) .compose .turntools:not(:has(.studio-sideask)) > .studio-refine')).toMatch(/margin-left:\s*auto/);
  });

  // The way to bring work in wears a frame of its own, the way the phone
  // already draws it.
  it("gives the add-file button a frame of its own", () => {
    expect(rule(".compose .studio-addfile")).toMatch(/border:\s*1px solid var\(--border\)/);
    expect(rule(".compose .studio-addfile")).toMatch(/border-radius:\s*50%/);
  });
});
