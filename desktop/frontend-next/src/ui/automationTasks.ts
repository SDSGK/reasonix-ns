import type { AutomationTask } from "../port/automation";

// The four states a task card reports. A one-off that has already run is done
// for good; otherwise enabled says whether the schedule is live, and the run
// count separates a task that has never fired from one that has.
export type AutomationRunState = "done" | "paused" | "idle" | "ran";

export function automationState(task: AutomationTask): AutomationRunState {
  const runs = task.runCount ?? 0;
  if (task.repeat === "once" && runs > 0) return "done";
  if (!task.enabled) return "paused";
  if (runs === 0) return "idle";
  return "ran";
}

function clockParts(time: string): [number, number] {
  const [h, m] = time.split(":").map(Number);
  return [Number.isFinite(h) ? h : 0, Number.isFinite(m) ? m : 0];
}

/** When the task is expected to fire next, in milliseconds. Done one-offs and
 *  tasks without a usable slot sort to the end. */
export function nextRunAt(task: AutomationTask, now = Date.now()): number {
  if (task.repeat === "once") {
    if ((task.runCount ?? 0) > 0) return Number.POSITIVE_INFINITY;
    return task.atUnix ? task.atUnix * 1000 : Number.POSITIVE_INFINITY;
  }
  const [h, m] = clockParts(task.time || "00:00");
  const next = new Date(now);
  next.setSeconds(0, 0);
  if (task.repeat === "hourly") {
    next.setMinutes(m);
    if (next.getTime() <= now) next.setHours(next.getHours() + 1);
    return next.getTime();
  }
  next.setHours(h, m, 0, 0);
  if (task.repeat === "weekly") {
    const days = (7 - next.getDay()) % 7;
    next.setDate(next.getDate() + days);
    if (next.getTime() <= now) next.setDate(next.getDate() + 7);
    return next.getTime();
  }
  if (next.getTime() <= now) next.setDate(next.getDate() + 1);
  return next.getTime();
}

/** Active tasks in the order they will fire next; finished one-offs drop to
 *  the bottom. */
export function sortTasks(tasks: readonly AutomationTask[], now = Date.now()): AutomationTask[] {
  return [...tasks].sort((a, b) => {
    const doneA = automationState(a) === "done";
    const doneB = automationState(b) === "done";
    if (doneA !== doneB) return doneA ? 1 : -1;
    const nextA = nextRunAt(a, now);
    const nextB = nextRunAt(b, now);
    if (nextA !== nextB) return nextA - nextB;
    return a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : String(a.createdAt).localeCompare(String(b.createdAt));
  });
}
