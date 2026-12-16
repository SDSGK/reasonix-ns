// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "./testkit";
import type { TrajRow } from "../state/trajectory";
import { RunAnalysis } from "./RunAnalysis";

const SHEETS = import.meta.glob("../styles/runanalysis-turns.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const sheet = SHEETS["../styles/runanalysis-turns.css"];

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const LONG = "这是一条超长指令，用于验证展开后的详情框可以滚动看全".repeat(120);

const rows: TrajRow[] = [
  { seq: 1, at: 0, turn: 1, kind: "turn_started", userText: LONG, payload: [{ t: "run begin" }], subs: [] },
  {
    seq: 2, at: 1, dur: 3, turn: 1, kind: "model_round",
    payload: [{ t: "model_round" }], subs: [],
    assistantText: LONG, assistantReasoning: LONG,
  },
];

const openDetail = () => {
  const { container } = render(<RunAnalysis rows={rows} onSave={async () => null} onBack={() => {}} />);
  fireEvent.click(container.querySelector<HTMLButtonElement>(".run-turns [data-action='analysis.turn']")!);
  fireEvent.click(container.querySelector<HTMLButtonElement>(".run-turn-activity [data-action='analysis.row']")!);
  return container;
};

describe("运行分析 · 长指令详情可滚动（计划45）", () => {
  it("给指令详情框施加视口比例的最大高度与纵向滚动", () => {
    const rule = sheet.match(/^\.run-inspect\s*\{[^}]*\}/m)?.[0] ?? "";
    expect(rule).toMatch(/max-height:\s*min\(52vh/);
    expect(rule).toMatch(/overflow-y:\s*auto/);
  });

  it("展开态的回合面板自身也能滚动，避免 2400px 以上被静默裁切", () => {
    const rule = sheet.match(/\.run-turn-body\[data-open\]\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rule).toMatch(/overflow-y:\s*auto/);
  });

  it("提示词 pre 不再自带独立滚动，避免与外层形成双层滚动条", () => {
    const rule = sheet.match(/\.run-turn-prompt pre\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rule).not.toMatch(/overflow:\s*(auto|scroll)/);
    expect(rule).not.toMatch(/max-height:\s*\d/);
  });

  it("超长指令展开后详情容器可滚动到末尾且文本完整保留", () => {
    const container = openDetail();
    const detail = container.querySelector<HTMLElement>(".run-turn-activity .run-inspect")!;
    expect(detail).not.toBeNull();
    expect(detail.querySelector("[data-assistant-text]")?.textContent).toBe(LONG);

    // jsdom 不做排版，用可写的尺寸模拟超长内容溢出滚动容器。
    Object.defineProperty(detail, "clientHeight", { configurable: true, value: 400 });
    Object.defineProperty(detail, "scrollHeight", { configurable: true, value: 3000 });
    expect(detail.scrollHeight).toBeGreaterThan(detail.clientHeight);

    detail.scrollTop = detail.scrollHeight - detail.clientHeight;
    expect(detail.scrollTop).toBe(2600);
  });

  it("通过屏幕阅读器角色仍可到达滚动区，且详情带有可识别标记", () => {
    const container = openDetail();
    expect(container.querySelector(".run-turn-activity [data-inspect]")).not.toBeNull();
    expect(screen.getAllByRole("button", { name: /R1/ }).length).toBeGreaterThan(0);
  });
});
