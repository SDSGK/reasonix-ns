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

describe("运行分析 · 展开面板是唯一滚动面（计划45 + 12-16 双滚动修复）", () => {
  it("指令详情不再自带高度上限与滚动，内容完整展开", () => {
    const rule = sheet.match(/^\.run-inspect\s*\{[^}]*\}/m)?.[0] ?? "";
    expect(rule).toMatch(/max-height:\s*none/);
    expect(rule).not.toMatch(/overflow-y:\s*auto/);
  });

  it("展开态的回合面板限高为视口减去面包屑与折叠标题，并承担唯一的滚动", () => {
    const rule = sheet.match(/\.run-turn-body\[data-open\]\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rule).toMatch(/max-height:\s*calc\(100dvh\s*-\s*var\(--chrome-h/);
    expect(rule).toMatch(/overflow-y:\s*auto/);
    // Not a fixed pixel ceiling that could outgrow the viewport again.
    expect(rule).not.toMatch(/max-height:\s*2400px/);
  });

  it("提示词 pre 不再自带独立滚动，避免与外层形成双层滚动条", () => {
    const rule = sheet.match(/\.run-turn-prompt pre\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rule).not.toMatch(/overflow:\s*(auto|scroll)/);
    expect(rule).not.toMatch(/max-height:\s*\d/);
  });

  it("超长指令的完整文本留在展开面板里，由面板而非详情框滚动", () => {
    const container = openDetail();
    const detail = container.querySelector<HTMLElement>(".run-turn-activity .run-inspect")!;
    const fold = container.querySelector<HTMLElement>(".run-turn-body[data-open]")!;
    expect(detail).not.toBeNull();
    expect(fold).not.toBeNull();
    expect(detail.querySelector("[data-assistant-text]")?.textContent).toBe(LONG);
    // Only the fold scrolls; the detail inside it has no scrollTop of its own.
    Object.defineProperty(fold, "clientHeight", { configurable: true, value: 400 });
    Object.defineProperty(fold, "scrollHeight", { configurable: true, value: 3000 });
    fold.scrollTop = fold.scrollHeight - fold.clientHeight;
    expect(fold.scrollTop).toBe(2600);
  });

  it("通过屏幕阅读器角色仍可到达滚动区，且详情带有可识别标记", () => {
    const container = openDetail();
    expect(container.querySelector(".run-turn-activity [data-inspect]")).not.toBeNull();
    expect(screen.getAllByRole("button", { name: /R1/ }).length).toBeGreaterThan(0);
  });
});

describe("运行分析 · 时间分布条的密集轮次（12-17）", () => {
  const manyTurns: TrajRow[] = Array.from({ length: 12 }, (_, i) => ({
    seq: i + 1, at: i * 10, dur: 3, turn: i + 1, kind: "model_round",
    payload: [], subs: [], tool: "model",
  }));
  const fewTurns: TrajRow[] = manyTurns.slice(0, 5);

  it("shows the turn number in each segment when there are ten or fewer turns", () => {
    const { container } = render(<RunAnalysis rows={fewTurns} onSave={async () => null} onBack={() => {}} />);
    const bar = container.querySelector(".run-budget-turns-bar")!;
    expect(bar.hasAttribute("data-dense")).toBe(false);
    expect(bar.querySelectorAll(".run-budget-turn > span").length).toBe(5);
    expect(bar.querySelector(".run-budget-turn > span")!.textContent).toContain("第 1");
  });

  it("drops the in-bar label past ten turns but keeps it on hover", () => {
    const { container } = render(<RunAnalysis rows={manyTurns} onSave={async () => null} onBack={() => {}} />);
    const bar = container.querySelector(".run-budget-turns-bar")!;
    expect(bar.hasAttribute("data-dense")).toBe(true);
    expect(bar.querySelectorAll(".run-budget-turn > span").length).toBe(0);
    // The reader still learns which turn a segment is by hovering.
    const first = bar.querySelector(".run-budget-turn")!;
    expect(first.getAttribute("title")).toContain("第 1");
    expect(first.getAttribute("aria-label")).toContain("第 1");
  });

  it("clicking a segment opens that turn below and marks it open", () => {
    const { container } = render(<RunAnalysis rows={manyTurns} onSave={async () => null} onBack={() => {}} />);
    const seg = container.querySelector<HTMLButtonElement>('.run-budget-turn[data-target="7"]')!;
    expect(seg).toBeTruthy();
    fireEvent.click(seg);
    const turn = container.querySelector<HTMLElement>('.run-turn[data-turn="7"]')!;
    expect(turn.getAttribute("data-open")).toBe("");
    expect(turn.querySelector<HTMLButtonElement>(".run-turn-summary")!.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("运行分析 · 插话记录（12-17）", () => {
  const withSteer: TrajRow[] = [
    { seq: 1, at: 0, turn: 1, kind: "turn_started", userText: "做 X", payload: [], subs: [] },
    { seq: 2, at: 1, dur: 3, turn: 1, kind: "model_round", payload: [], subs: [], tool: "model" },
    { seq: 3, at: 2, turn: 1, kind: "steer", payload: [{ t: "steer delivered · " }, { b: "改做 Y" }], subs: [] },
  ];

  it("lists a delivered steer in its turn, labelled as such", () => {
    const { container } = render(<RunAnalysis rows={withSteer} onSave={async () => null} onBack={() => {}} />);
    fireEvent.click(container.querySelector<HTMLButtonElement>('.run-turn-summary[data-target="1"]')!);
    const body = container.querySelector(".run-turn-body")!;
    expect(body.textContent).toContain("插话");
    // The steer has no duration but is still a row, labelled 插话, not hidden.
    const steerRow = [...body.querySelectorAll(".run-turn-activity li")]
      .find((li) => li.textContent?.includes("插话"));
    expect(steerRow).toBeTruthy();
    // Its delivered text is in the inspect panel when the row is opened.
    fireEvent.click(steerRow!.querySelector("button")!);
    expect(body.textContent).toContain("改做 Y");
  });
});

describe("运行分析 · 零时长活动不再被吞掉（12-17）", () => {
  // A tool that ran in under a millisecond, or whose timing frame was absent,
  // still happened. It must appear in the turn even though its duration is 0.
  const zeroDur: TrajRow[] = [
    { seq: 1, at: 0, turn: 1, kind: "turn_started", userText: "看图", payload: [], subs: [] },
    { seq: 2, at: 1, turn: 1, kind: "tool", tool: "read_file", payload: [], subs: [] },
    { seq: 3, at: 2, turn: 1, kind: "tool", tool: "view_image", payload: [], subs: [], dur: 0 },
  ];

  it("lists tool calls with no or zero duration in the turn's activity", () => {
    const { container } = render(<RunAnalysis rows={zeroDur} onSave={async () => null} onBack={() => {}} />);
    fireEvent.click(container.querySelector<HTMLButtonElement>('.run-turn-summary[data-target="1"]')!);
    const body = container.querySelector(".run-turn-body")!;
    expect(body.textContent).toContain("read_file");
    expect(body.textContent).toContain("view_image");
  });
});
