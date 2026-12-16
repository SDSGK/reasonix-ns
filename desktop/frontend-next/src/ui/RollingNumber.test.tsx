// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "./testkit";
import { RollingNumber } from "./RollingNumber";
import { tokens } from "../i18n/format";

afterEach(cleanup);

describe("the rolling number", () => {
  it("shows the value as text for assistive tech even though digits are strips", () => {
    const view = render(<RollingNumber value={1234} format={(n) => n.toLocaleString()} />);
    expect(view.container.querySelector(".rollnum")!.getAttribute("aria-label")).toBe("1,234");
    expect(view.container.querySelector(".rollnum-sr")!.textContent).toBe("1,234");
  });

  it("makes each digit a 0-9 strip and leaves separators as plain glyphs", () => {
    const view = render(<RollingNumber value={1234} format={(n) => n.toLocaleString()} />);
    // "1,234" -> four digit cells and one comma glyph.
    expect(view.container.querySelectorAll(".rollnum-cell")).toHaveLength(4);
    expect(view.container.querySelector(".rollnum-glyph")!.textContent).toBe(",");
    const strip = view.container.querySelector(".rollnum-strip")!;
    expect(strip.children).toHaveLength(10);
    expect(strip.getAttribute("style")).toContain("translateY(-10%)"); // first digit 1
  });

  it("moves the strip when the value changes", () => {
    const view = render(<RollingNumber value={1} />);
    expect(view.container.querySelector(".rollnum-strip")!.getAttribute("style")).toContain("translateY(-10%)");
    view.rerender(<RollingNumber value={7} />);
    expect(view.container.querySelector(".rollnum-strip")!.getAttribute("style")).toContain("translateY(-70%)");
  });

  it("renders compact token counts with the unit as glyphs, digits as strips", () => {
    const view = render(<RollingNumber value={1200} format={tokens} />);
    expect(view.container.querySelector(".rollnum")!.getAttribute("aria-label")).toBe(tokens(1200));
    // The suffix (k) and any '.' are plain; the digit characters are cells.
    const text = tokens(1200);
    const digits = [...text].filter((c) => "0123456789".includes(c)).length;
    expect(view.container.querySelectorAll(".rollnum-cell")).toHaveLength(digits);
  });
});
