import { describe, expect, it } from "vitest";
import type { AutomationTask } from "../port/automation";
import { automationState, nextRunAt, sortTasks } from "./automationTasks";

const task = (patch: Partial<AutomationTask>): AutomationTask => ({
  id: "auto-1", name: "任务", prompt: "做事", repeat: "daily", time: "09:00", scope: "",
  permission: "yolo", unattended: "default-first", enabled: true, createdAt: 1, ...patch,
});

describe("automation task states", () => {
  it("marks a one-off that ran as done even while enabled", () => {
    expect(automationState(task({ repeat: "once", runCount: 1, enabled: true }))).toBe("done");
  });
  it("shows paused for a disabled task, idle before its first run, ran after", () => {
    expect(automationState(task({ enabled: false, runCount: 0 }))).toBe("paused");
    expect(automationState(task({ enabled: true, runCount: 0 }))).toBe("idle");
    expect(automationState(task({ enabled: true, runCount: 3 }))).toBe("ran");
  });
});

describe("automation task ordering", () => {
  const now = new Date(2026, 11, 31, 13, 0, 0).getTime();

  it("computes the next slot for each repeat", () => {
    expect(nextRunAt(task({ repeat: "hourly", time: "13:30" }), now)).toBe(new Date(2026, 11, 31, 13, 30).getTime());
    expect(nextRunAt(task({ repeat: "daily", time: "12:00" }), now)).toBe(new Date(2027, 0, 1, 12, 0).getTime());
    expect(nextRunAt(task({ repeat: "weekly", time: "09:00" }), now)).toBe(new Date(2027, 0, 3, 9, 0).getTime());
    expect(nextRunAt(task({ repeat: "once", atUnix: 1798711200, runCount: 0 }), now)).toBe(1798711200000);
    expect(nextRunAt(task({ repeat: "once", runCount: 1 }), now)).toBe(Number.POSITIVE_INFINITY);
  });

  it("sorts active tasks by next run and drops a completed one-off to the bottom", () => {
    const done = task({ id: "done", repeat: "once", runCount: 1, atUnix: 1, enabled: true });
    const hourly = task({ id: "hourly", repeat: "hourly", time: "13:30" });
    const once = task({ id: "once", repeat: "once", atUnix: Math.floor(new Date(2026, 11, 31, 14, 0).getTime() / 1000) });
    const daily = task({ id: "daily", repeat: "daily", time: "15:00" });
    const paused = task({ id: "paused", repeat: "daily", time: "14:30", enabled: false });
    const out = sortTasks([done, daily, paused, once, hourly], now).map((t) => t.id);
    expect(out).toEqual(["hourly", "once", "paused", "daily", "done"]);
  });
});
