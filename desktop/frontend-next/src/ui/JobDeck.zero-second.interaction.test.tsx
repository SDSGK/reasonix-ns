// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "./testkit";
import { DeckChips } from "./DeckChips";
import type { JobEntry } from "../port/port";

afterEach(cleanup);

// An ended task whose clock reads zero seconds. The wire may name its ending
// something the rail has no word for, and such an ending reads as done.
const zero = (over: Partial<JobEntry> = {}): JobEntry =>
  ({ id: "z1", kind: "bash", label: "cd src", status: "exited", startedAt: 1_000, endedAt: 1_400, exitCode: 0, ...over }) as JobEntry;

const took = (over: Partial<JobEntry> = {}): JobEntry =>
  ({ ...zero(), id: "t1", label: "go test ./...", startedAt: 1_000, endedAt: 31_000, ...over }) as JobEntry;

const draw = (jobs: JobEntry[], open: "" | "jobs" = "jobs") =>
  render(<DeckChips jobs={jobs} open={open} onOpen={vi.fn()} />).container;

describe("the rail's ended tasks that took no time", () => {
  it("leaves a zero-second task that ended well out of the list and off the chip", () => {
    const box = draw([zero()]);
    expect(box.querySelector(".job-deck-row")).toBeNull();
    expect(box.querySelector(".studio-deck-anchor")).toBeNull();
  });

  it("still lists an ended task that took time", () => {
    const box = draw([took()]);
    const rows = [...box.querySelectorAll(".job-deck-row")];
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector(".job-deck-time")?.textContent).toBe("30 秒 · 已完成");
  });

  it("keeps a failure, a stop and an interruption however briefly they ended", () => {
    const jobs = [zero({ id: "f1", status: "failed", exitCode: 1 }), zero({ id: "k1", status: "killed" }), zero({ id: "i1", status: "interrupted" })];
    const box = render(<DeckChips jobs={jobs} open="jobs" onOpen={vi.fn()} onReadJob={vi.fn()} />).container;
    const rows = [...box.querySelectorAll(".job-deck-row")];
    expect(rows.map((r) => r.querySelector(".job-deck-time")?.textContent)).toEqual(["0 秒 · 失败", "0 秒 · 已停止", "0 秒 · 已中断"]);
    expect(box.querySelectorAll('[data-action="job.view"]')).toHaveLength(3);
  });

  it("counts on the chip what the list holds", () => {
    const box = draw([zero(), zero({ id: "z2" }), took()], "");
    expect(box.querySelector('[data-action="deck.jobs"] b')?.textContent).toBe("1");
    expect(box.querySelector('[data-action="deck.jobs"] span')?.textContent).toBe("个后台任务 · 都结束了");
  });

  it("keeps an ended task that carries no ending time, which reads no seconds at all", () => {
    const box = draw([zero({ endedAt: undefined })]);
    expect(box.querySelectorAll(".job-deck-row")).toHaveLength(1);
    expect(box.querySelector(".job-deck-time")?.textContent).toBe("已完成");
  });

  it("clears every ended task, the zero-second ones included", () => {
    const onClearJobs = vi.fn();
    const box = render(<DeckChips jobs={[zero(), took()]} open="jobs" onOpen={vi.fn()} onClearJobs={onClearJobs} />).container;
    (box.querySelector('[data-action="job.clear"]') as HTMLButtonElement).click();
    expect(onClearJobs).toHaveBeenCalledWith(["z1", "t1"]);
  });
});
