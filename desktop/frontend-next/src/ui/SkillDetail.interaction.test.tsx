// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "./testkit";
import { SkillDetail } from "./SkillDetail";
import type { CompletionItem } from "../port/model";

afterEach(cleanup);

const item: CompletionItem = {
  label: "/mcp__docs__summarize",
  insert: "/mcp__docs__summarize ",
  hint: "把一叠文档读成一段摘要",
  kind: "prompt",
  args: [{ name: "topic", description: "要覆盖的内容", required: true }, { name: "length" }],
  moreArgs: 3,
};

const draw = (over: Partial<React.ComponentProps<typeof SkillDetail>> = {}) => {
  const home = { current: document.createElement("div") };
  const props = {
    item,
    home,
    bodyRef: { current: null },
    onSwitch: vi.fn(),
    onRelease: vi.fn(),
    onLeave: vi.fn(),
    ...over,
  };
  render(<SkillDetail {...props} />);
  return props;
};

it("says the whole description and every declared argument, not the one line the row shows", () => {
  draw();
  const panel = screen.getByRole("dialog");
  expect(panel.getAttribute("aria-label")).toBe("mcp__docs__summarize 的详情");
  expect(panel.textContent).toContain("把一叠文档读成一段摘要");
  expect(panel.textContent).toContain("topic 必填 · 要覆盖的内容");
  expect(panel.textContent).toContain("length 可选");
  expect(panel.textContent).toContain("还有 3 项");
});

it("walks the rows from the panel with the left and right arrows", () => {
  const props = draw();
  const body = screen.getByRole("dialog").querySelector(".skilldetail-body")!;
  fireEvent.keyDown(body, { key: "ArrowRight" });
  expect(props.onSwitch).toHaveBeenCalledWith(1);
  fireEvent.keyDown(body, { key: "ArrowLeft" });
  expect(props.onSwitch).toHaveBeenCalledWith(-1);
});

it("scrolls the panel with the up and down arrows instead of moving the highlight", () => {
  draw();
  const body = screen.getByRole("dialog").querySelector(".skilldetail-body")! as HTMLElement;
  body.scrollTop = 120;
  fireEvent.keyDown(body, { key: "ArrowDown" });
  expect(body.scrollTop).toBe(168);
  fireEvent.keyDown(body, { key: "ArrowUp" });
  expect(body.scrollTop).toBe(120);
});

it("gives the focus back to the box the panel was read from on Escape", () => {
  const props = draw();
  const body = screen.getByRole("dialog").querySelector(".skilldetail-body")!;
  fireEvent.keyDown(body, { key: "Escape" });
  expect(props.onRelease).toHaveBeenCalled();
  expect(props.onLeave).not.toHaveBeenCalled();
});

it("closes the whole menu when the focus leaves the panel for somewhere else", () => {
  const props = draw();
  const body = screen.getByRole("dialog").querySelector(".skilldetail-body")!;
  fireEvent.blur(body, { relatedTarget: document.body });
  expect(props.onLeave).toHaveBeenCalled();
  expect(props.onRelease).not.toHaveBeenCalled();
});

it("keeps the menu open when the focus goes back to the box that owns the list", () => {
  const home = document.createElement("div");
  const back = document.createElement("textarea");
  home.appendChild(back);
  const props = draw({ home: { current: home } });
  const body = screen.getByRole("dialog").querySelector(".skilldetail-body")!;
  fireEvent.blur(body, { relatedTarget: back });
  expect(props.onRelease).toHaveBeenCalled();
  expect(props.onLeave).not.toHaveBeenCalled();
});
