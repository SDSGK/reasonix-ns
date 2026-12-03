// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "./testkit";
import { DeckChips } from "./DeckChips";
import type { JobEntry } from "../port/port";

afterEach(cleanup);

// A task that ended in a blink: the shell answered before a person could read
// it. It stays in the record and in the metrics panel, not in the rail.
const blink = (over: Partial<JobEntry> = {}): JobEntry =>
  ({ id: "b1", kind: "bash", label: "cd src", status: "done", startedAt: 1_000, endedAt: 1_400, exitCode: 0, ...over }) as JobEntry;

const slow = (over: Partial<JobEntry> = {}): JobEntry =>
  ({ id: "s1", kind: "bash", label: "go test ./...", status: "done", startedAt: 1_000, endedAt: 30_000, exitCode: 0, ...over }) as JobEntry;

const failed = (over: Partial<JobEntry> = {}): JobEntry =>
  ({ id: "f1", kind: "bash", label: "go build ./...", status: "failed", startedAt: 1_000, endedAt: 1_200, exitCode: 1, ...over }) as JobEntry;

describe("the rail's ended tasks", () => {
  it("leaves a task that ended in a blink out of the list", () => {
    const box = render(<DeckChips jobs={[blink()]} open="jobs" onOpen={vi.fn()} />).container;
    expect(box.querySelector(".job-deck-row")).toBeNull();
    expect(box.querySelector(".studio-deck-anchor")).toBeNull();
  });

  it("keeps a task that took real time, and one that failed however briefly", () => {
    const box = render(<DeckChips jobs={[slow(), failed()]} open="jobs" onOpen={vi.fn()} />).container;
    const rows = [...box.querySelectorAll(".job-deck-row")];
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector(".job-deck-time")?.textContent).toBe("29 秒 · 已完成");
    expect(rows[1].querySelector(".job-deck-time")?.textContent).toBe("0 秒 · 失败");
  });

  it("counts on the chip what the list holds, the blink ones excluded", () => {
    const box = render(<DeckChips jobs={[blink(), blink({ id: "b2" }), slow()]} open="" onOpen={vi.fn()} />).container;
    const chip = box.querySelector('[data-action="deck.jobs"]')!;
    expect(chip.querySelector("b")?.textContent).toBe("1");
    expect(chip.querySelector("span")?.textContent).toBe("个后台任务 · 都结束了");
  });

  it("still says a failure out loud", () => {
    const box = render(<DeckChips jobs={[blink(), slow(), failed()]} open="" onOpen={vi.fn()} />).container;
    const chip = box.querySelector('[data-action="deck.jobs"]')!;
    expect(chip.querySelector("b")?.textContent).toBe("1");
    expect(chip.querySelector("span")?.textContent).toBe("个后台任务失败了");
  });

  it("clears every ended task, the blink ones included", () => {
    const onClearJobs = vi.fn();
    const box = render(<DeckChips jobs={[blink(), slow()]} open="jobs" onOpen={vi.fn()} onClearJobs={onClearJobs} />).container;
    (box.querySelector('[data-action="job.clear"]') as HTMLButtonElement).click();
    expect(onClearJobs).toHaveBeenCalledWith(["b1", "s1"]);
  });
});
