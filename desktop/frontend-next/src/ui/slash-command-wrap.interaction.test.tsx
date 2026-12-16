// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "./testkit";
import { CompletionMenu } from "./Completion";
import type { CompletionItem } from "../port/model";

const SHEETS = import.meta.glob(["../styles/app.css", "../design/composer.css"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const app = SHEETS["../styles/app.css"];

afterEach(cleanup);

const LONG = "/reasonix-pet:pet:open-the-very-long-subcommand-name-that-used-to-wrap";

const items: CompletionItem[] = [
  { label: LONG, insert: LONG + " ", hint: "超长子命令", descend: true, kind: "prompt" },
  { label: "/compact", insert: "/compact ", kind: "builtin" },
];

const draw = (detail?: React.ReactNode) =>
  render(<CompletionMenu id="m" items={items} active={0} kind="slash" query="" kb={false}
    onPick={() => {}} onHover={() => {}} detail={detail} />);

describe("斜杠面板 · 长指令展开箭头同行（计划47）", () => {
  it("标签行不换行，超长命令名以省略号收尾，箭头固定在行尾不收缩", () => {
    const lb = app.match(/\.slashmenu \.lb\s*\{[^}]*\}/)?.[0] ?? "";
    expect(lb).toMatch(/display:\s*flex/);
    expect(lb).toMatch(/white-space:\s*nowrap/);
    expect(lb).toMatch(/max-width:\s*100%/);

    const name = app.match(/\.slashmenu \.lb-name\s*\{[^}]*\}/)?.[0] ?? "";
    expect(name).toMatch(/min-width:\s*0/);
    expect(name).toMatch(/overflow:\s*hidden/);
    expect(name).toMatch(/text-overflow:\s*ellipsis/);
    expect(name).toMatch(/white-space:\s*nowrap/);

    const arrow = app.match(/\.slashmenu \.ah\s*\{[^}]*\}/)?.[0] ?? "";
    expect(arrow).toMatch(/flex(?:-shrink)?:\s*(none|0)/);
  });

  it("把命令名包进可省略的标签，箭头留在标签内但与文字同级", () => {
    const { container } = draw();
    const label = container.querySelector<HTMLElement>(".slashmenu .mi .lb")!;
    const name = label.querySelector<HTMLElement>(".lb-name")!;
    const arrow = label.querySelector<HTMLElement>(".ah")!;

    expect(name.textContent).toBe(LONG);
    expect(arrow).not.toBeNull();
    expect(name.contains(arrow)).toBe(false);
    expect(arrow.parentElement).toBe(label);
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });

  it("有右侧详情时同样保持箭头与命令同级，不被详情列挤到第二行", () => {
    const { container } = draw(<aside className="skilldetail" data-testid="detail" />);
    const menu = container.querySelector<HTMLElement>(".slashmenu")!;
    expect(menu.classList.contains("has-detail")).toBe(true);
    const label = menu.querySelector<HTMLElement>(".mi .lb")!;
    expect(label.querySelector(".lb-name")?.textContent).toBe(LONG);
    expect(label.querySelector(".ah")?.parentElement).toBe(label);
    expect(screen.getByTestId("detail")).not.toBeNull();
  });

  it("不带子命令的指令不渲染箭头", () => {
    const { container } = draw();
    const rows = container.querySelectorAll<HTMLElement>(".slashmenu .mi");
    expect(rows[1].querySelector(".ah")).toBeNull();
  });
});
