// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "./testkit";
import type { TrajRow } from "../state/trajectory";
import { RunAnalysis } from "./RunAnalysis";

beforeEach(() => { vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const rows: TrajRow[] = [
  {
    seq: 1, at: 0, turn: 1, kind: "turn_started",
    userText: "查看登录失败原因并给出修复建议",
    payload: [{ t: "run begin · 查看登录失败原因并给出修复建议" }], subs: [],
  },
  {
    seq: 2, at: 1, dur: 4, turn: 1, kind: "model_round",
    payload: [{ t: "model_round" }], subs: [],
    ttft: 1.2, out: 800, totalTokens: 1200, peakTokens: 900,
    assistantText: "日志显示 token 已过期。", assistantReasoning: "先查认证日志",
  },
  {
    seq: 3, at: 2, dur: 2, turn: 1, kind: "tool", tool: "web_fetch",
    toolArgs: '{"url":"https://example.test"}', toolOutput: "401 unauthorized",
    startedAt: 1700000000000, endedAt: 1700000002000,
    payload: [{ t: "tool " }, { b: "web_fetch" }], subs: [],
  },
  { seq: 4, at: 3.2, turn: 1, kind: "protocol_recovery", payload: [{ t: "retry 1/2" }], subs: [] },
  {
    seq: 5, at: 10, turn: 2, kind: "turn_started", userText: "再试一次",
    payload: [{ t: "run begin · 再试一次" }], subs: [],
  },
  { seq: 6, at: 11, dur: 3, turn: 2, kind: "model_round", payload: [{ t: "model_round" }], subs: [] },
];

const onSave = async () => null;
const renderAnalysis = (list = rows, availability?: "complete") =>
  render(<RunAnalysis rows={list} availability={availability} onSave={onSave} onBack={() => {}} />);

describe("RunAnalysis by user turn", () => {
  it("does not invent metrics before a run exists", () => {
    renderAnalysis([]);
    expect(screen.getByText("还没有可分析的运行")).toBeTruthy();
  });

  it("keeps the header, summary cards and export contract", async () => {
    const save = vi.fn(async (_name: string, _content: string) => "D:/exports/trajectory.json");
    render(<RunAnalysis rows={rows} availability="complete" onSave={save} onBack={() => {}} />);
    expect(screen.getByText("运行分析")).toBeTruthy();
    expect(screen.getByText("工具耗时")).toBeTruthy();
    expect(screen.getByText("6 条记录")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "导出运行记录" }));
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    const [name, content] = save.mock.calls[0];
    expect(name).toMatch(/^trajectory-.*\.json$/);
    const exported = JSON.parse(content);
    expect(exported.availability).toBe("complete");
    expect(exported.rows.map((row: { seq: number }) => row.seq)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("exports one turn's own rows on demand", async () => {
    const save = vi.fn(async (_name: string, _content: string) => null);
    render(<RunAnalysis rows={rows} availability="complete" onSave={save} onBack={() => {}} />);
    const buttons = screen.getAllByRole("button", { name: "导出本轮运行记录" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    const [name, content] = save.mock.calls[0];
    expect(name).toMatch(/^trajectory-turn-2-.*\.json$/);
    expect(JSON.parse(content).rows.map((row: { seq: number }) => row.seq)).toEqual([5, 6]);
  });

  it("renders one time-distribution bar split into a segment per turn", () => {
    const { container } = renderAnalysis();
    const bars = [...container.querySelectorAll<HTMLElement>(".run-budget-turns .run-budget-turns-bar")];
    expect(bars).toHaveLength(1);
    const segments = [...bars[0].querySelectorAll<HTMLElement>(".run-budget-turn")];
    expect(segments).toHaveLength(2);
    expect(segments[0].querySelector("span")?.textContent).toBe("第 1 回合");
    expect(segments[0].title).toContain("第 1 回合");
    expect(segments[0].title).toContain("累计活动");
    const titles = [...segments[0].querySelectorAll<HTMLElement>("i")].map((i) => i.title);
    expect(titles.some((title) => title.includes("模型 4.0s"))).toBe(true);
    expect(titles.some((title) => title.includes("工具 2.0s"))).toBe(true);
    expect(segments[1].querySelector("span")?.textContent).toBe("第 2 回合");
  });

  it("sizes each turn segment by its share of the run's activity time", () => {
    const { container } = renderAnalysis();
    const segments = [...container.querySelectorAll<HTMLElement>(".run-budget-turns .run-budget-turn")];
    const widths = segments.map((s) => parseFloat(s.style.width));
    expect(widths[0]).toBeCloseTo(66.67, 1);
    expect(widths[1]).toBeCloseTo(33.33, 1);
  });

  it("shows each user question in the turn list and expands its full instruction", () => {
    const { container } = renderAnalysis();
    const summaries = [...container.querySelectorAll<HTMLElement>(".run-turns [data-action='analysis.turn']")];
    expect(summaries.map((s) => s.textContent)).toEqual([
      expect.stringContaining("查看登录失败原因并给出修复建议"),
      expect.stringContaining("再试一次"),
    ]);
    expect(container.querySelector(".run-turn-prompt")).toBeNull();

    fireEvent.click(summaries[0]);
    expect(summaries[0].getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".run-turn-prompt pre")?.textContent).toBe("查看登录失败原因并给出修复建议");
    expect(container.querySelector(".run-turn-sticky")).not.toBeNull();
    expect(container.querySelector(".run-turn-body")?.getAttribute("data-open")).toBe("");

    fireEvent.click(summaries[1]);
    expect(summaries[0].getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".run-turn-prompt pre")?.textContent).toBe("再试一次");
  });

  it("animates a fold before unmounting the expanded panel", () => {
    vi.useFakeTimers();
    const { container } = renderAnalysis();
    const summary = container.querySelector<HTMLButtonElement>(".run-turns [data-action='analysis.turn']")!;
    fireEvent.click(summary);
    const body = container.querySelector<HTMLElement>(".run-turn-body")!;
    expect(body.getAttribute("data-open")).toBe("");
    fireEvent.click(summary);
    expect(summary.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".run-turn-body")).toBe(body);
    expect(container.querySelector(".run-turn-body")?.getAttribute("data-open")).toBeNull();
    act(() => { vi.advanceTimersByTime(300); });
    expect(container.querySelector(".run-turn-body")).toBeNull();
  });

  it("opens a turn's R1 row and shows the model and tool facts that were recorded", () => {
    const { container } = renderAnalysis();
    fireEvent.click(container.querySelector<HTMLButtonElement>(".run-turns [data-action='analysis.turn']")!);
    const activityRows = [...container.querySelectorAll<HTMLButtonElement>(".run-turn-activity [data-action='analysis.row']")];
    expect(activityRows).toHaveLength(3);
    expect(activityRows[0].textContent).toContain("R1");

    fireEvent.click(activityRows[0]);
    const model = container.querySelector<HTMLElement>(".run-turn-activity .run-inspect")!;
    expect(model.textContent).toContain("首轮响应");
    expect(model.textContent).toContain("1.20s");
    expect(model.textContent).toContain("token 峰值（观测）");
    expect(model.textContent).toContain("900");
    expect(model.textContent).toContain("平均 token/秒");
    expect(model.textContent).toContain("200");
    expect(model.textContent).toContain("总计 token");
    expect(model.textContent).toContain("1.2k");
    expect(model.querySelector("[data-assistant-text]")?.textContent).toBe("日志显示 token 已过期。");
    expect(model.querySelector("[data-assistant-reasoning]")?.textContent).toBe("先查认证日志");

    fireEvent.click(activityRows[1]);
    const tool = container.querySelector<HTMLElement>(".run-turn-activity .run-inspect")!;
    expect(tool.textContent).toContain('{"url":"https://example.test"}');
    expect(tool.textContent).toContain("401 unauthorized");
    expect(tool.querySelectorAll("[data-missing]")).toHaveLength(0);

    fireEvent.click(container.querySelectorAll<HTMLButtonElement>(".run-turns [data-action='analysis.turn']")[1]);
    fireEvent.click(container.querySelector<HTMLButtonElement>(".run-turn-activity [data-action='analysis.row']")!);
    expect(container.querySelector(".run-turn-activity .run-inspect")?.textContent).toContain("内核未发，需后端补");
  });

  it("keeps copied instructions copyable without turning the question into a truncated label", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { container } = renderAnalysis();
    fireEvent.click(container.querySelector<HTMLButtonElement>(".run-turns [data-action='analysis.turn']")!);
    fireEvent.click(screen.getByRole("button", { name: "复制指令" }));
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith("查看登录失败原因并给出修复建议"));
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "已复制" })).toBeTruthy());
  });

  it("puts a back control beside the title and hands the press to the caller", () => {
    const onBack = vi.fn();
    render(<RunAnalysis rows={rows} onSave={async () => null} onBack={onBack} />);
    fireEvent.click(screen.getByRole("button", { name: "返回正文" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe("the raw timeline stays available as an optional detail", () => {
  const openRaw = () => fireEvent.click(screen.getByText("原始时间线（可选细节）"));

  it("keeps the signal rail and its self-explanation", () => {
    const moments: TrajRow[] = [...rows, { seq: 9, at: 2, turn: 1, kind: "note", payload: [{ t: "checkpoint" }], subs: [] }];
    renderAnalysis(moments);
    expect(screen.getByText("信号轨")).toBeTruthy();
    expect(screen.getByText(/位置就是时间，无法拖动/)).toBeTruthy();
    openRaw();
    fireEvent.click(document.querySelector<HTMLButtonElement>("[data-action='analysis.signal'][data-target='9']")!);
    expect(document.querySelector(".run-signals .run-inspect")).not.toBeNull();
  });

  it("draws no rail when nothing is a moment", () => {
    renderAnalysis(rows.slice(1, 3));
    expect(screen.queryByText("信号轨")).toBeNull();
  });

  it("zooms one shared timeline and keeps the inspected row selected", () => {
    const { container } = renderAnalysis();
    const slider = screen.getByRole("slider", { name: "时间轴缩放" });
    const scroller = screen.getByRole("region", { name: "时间轴" });
    const canvas = container.querySelector<HTMLElement>(".run-timeline-canvas")!;
    openRaw();
    fireEvent.change(slider, { target: { value: "8" } });
    expect(canvas.style.width).toBe("800%");
    scroller.scrollLeft = 300;
    fireEvent.click(screen.getByRole("button", { name: "重置缩放" }));
    expect(canvas.style.width).toBe("100%");
    expect(scroller.scrollLeft).toBe(0);
  });

  it("keeps timeline durations finite and exact at maximum zoom", () => {
    const timed: TrajRow[] = [
      { seq: 1, at: 10, dur: .1, kind: "tool", tool: "bash", payload: [{ t: "short" }], subs: [] },
      { seq: 2, at: 20, dur: 0, kind: "protocol_recovery", payload: [{ t: "retry zero" }], subs: [] },
      { seq: 3, at: 30, kind: "protocol_recovery", payload: [{ t: "retry unknown" }], subs: [] },
      { seq: 4, at: 40, dur: 10, kind: "model_round", payload: [{ t: "long" }], subs: [] },
      { seq: 5, at: 100, kind: "event", payload: [], subs: [] },
    ];
    const { container } = renderAnalysis(timed);
    openRaw();
    fireEvent.change(screen.getByRole("slider"), { target: { value: "16" } });
    const bars = [...container.querySelectorAll<HTMLElement>(".run-rounds .run-round-track > i")];
    expect(bars.map((bar) => bar.style.left)).toEqual(["10%", "20%", "30%", "40%"]);
    expect(bars.map((bar) => bar.style.width)).toEqual(["0.1%", "0%", "0%", "10%"]);
  });

  it("folds simultaneous signals into one counted marker with every signal inspectable", () => {
    const moments: TrajRow[] = Array.from({ length: 12 }, (_, seq) => ({
      seq, at: 0, kind: "checkpoint", payload: [{ t: `signal ${seq}` }], subs: [],
    }));
    const { container } = renderAnalysis(moments);
    openRaw();
    const rail = container.querySelector<HTMLElement>(".run-signal-line")!;
    const marker = rail.querySelector<HTMLButtonElement>("[data-action='analysis.signal']")!;
    expect(rail.querySelectorAll("[data-action='analysis.signal']")).toHaveLength(1);
    expect(marker.textContent).toBe("12");
    fireEvent.click(marker);
    const items = [...container.querySelectorAll<HTMLButtonElement>(".run-signal-group [data-action='analysis.signal']")];
    expect(items).toHaveLength(12);
    fireEvent.click(items[0]);
    expect(container.querySelector(".run-signal-group .run-inspect p")?.textContent).toBe("signal 0");
  });
});
