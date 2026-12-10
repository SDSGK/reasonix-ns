import type { Tool } from "../port/wire";
import type { StateTool } from "../state/outputcap";
import { t } from "../i18n";
import type { SubagentState } from "../port/subagent";
import { toolFailed } from "./cards/outcome";

// One reading of "what left this context". The kernel marks a dispatch with a
// profile; the tool name cannot say it, because every dispatcher is reached
// through the use_capability proxy and the card carries the proxy's name.
export const isDelegation = (tool: Tool): boolean => tool.profile != null;

// A dispatch opens at least one context; a batch opens as many as it declared.
export const agentsOf = (tool: Tool): number => Math.max(tool.profile?.count ?? 1, 1);

// The rows nested under a dispatch are the delegate's own calls — steps, not
// delegates. Counting them as delegates is what turned one sub-agent doing 64
// things into "64 subagents"; the number of delegates only ever comes from the
// dispatch itself.
export function nestLabel(who: string | undefined, count: number | undefined, steps: number): string {
  if (count && count > 1) return t("subagent.n_subagents_steps_steps", { n: count, steps });
  if (who) return t("subagent.name_took_n_steps", { name: who, n: steps });
  return t("subagent.the_subagent_took_n_steps", { n: steps });
}

// What a child ran on, as the kernel recorded it when the run started: the
// provider/model reference and the effort. The full reference is the title.
export const ranLabel = (p: Tool["profile"]): string => (p?.model ? [p.model, p.effort].filter(Boolean).join(" · ") : "");

// The same, for a row with no room: the model name is what tells two runs apart,
// so it is all the row keeps ("…/deepseek-v4-pro"); the provider and the effort are
// the title.
export const ranShort = (p: Tool["profile"]): string => {
  if (!p?.model) return "";
  const at = p.model.lastIndexOf("/");
  return at >= 0 ? `…/${p.model.slice(at + 1)}` : p.model;
};

// What a delegate is called: the task it was given when the kernel said so,
// and the profile's own name otherwise. Two runs of the same skill are told
// apart by the first, where the name says the same thing about both.
export interface DelegateNames {
  /** The brief the model wrote: what this delegate is doing. */
  title: string;
  /** The whole of it, for the reader who wants the sentence the row cut. */
  full: string;
  /** The skill or tool that runs it, when that says something the brief does not. */
  origin: string;
}

// A brief is a sentence the model wrote, and a row is not a place for a
// paragraph: what does not fit is cut, and the whole of it stays in the row's
// title for the reader who wants it.
const BRIEF_MAX = 48;

const trimBrief = (s: string): string => {
  const chars = [...s];
  return chars.length > BRIEF_MAX ? `${chars.slice(0, BRIEF_MAX - 1).join("")}…` : s;
};

export const delegateNames = (label?: string, name?: string): DelegateNames => {
  const brief = (label ?? "").trim();
  const who = (name ?? "").trim();
  return brief && brief !== who
    ? { title: trimBrief(brief), full: brief, origin: who }
    : { title: who, full: who, origin: "" };
};

// How many sub-agents the session holds, and where each one stands. A
// dispatch that opened several sub-agents counts them all under the state the
// dispatch itself reached: the transcript says one thing about the batch.
export interface SubagentCounts {
  running: number;
  /** Waiting for a slot: it is not working and it has not broken. */
  queued: number;
  done: number;
  failed: number;
  total: number;
}

export const countsOf = (tasks: { running: boolean; tool: Tool }[]): SubagentCounts => {
  let running = 0;
  let queued = 0;
  let done = 0;
  let failed = 0;
  for (const x of tasks) {
    const n = agentsOf(x.tool);
    const status = delegateStatus(x.running, x.tool);
    if (status === "running") running += n;
    else if (status === "queued") queued += n;
    else if (status === "done") done += n;
    else failed += n;
  }
  return { running, queued, done, failed, total: running + queued + done + failed };
};

// What a run is called: a skill run is told apart by the brief the model
// wrote, since the skill's own name says the same thing about every run of
// it; a dispatched task keeps the title the model gave it.
export const runNames = (run: { name: string; label?: string; kind: string }): DelegateNames =>
  run.kind === "skill"
    ? delegateNames(run.label, run.name)
    : { title: run.name, full: run.name, origin: run.label ?? "" };

// Where a delegate stands in the order a reader wants it: what is still
// working first, then what landed, then what broke. A broken one is last
// because it is the one the reader will look at on purpose, not the one
// they are waiting on. A queued one waits like a working one does.
export const stateRank = (status: DelegateStatus): number =>
  status === "running" || status === "queued" ? 0 : status === "done" ? 1 : 2;

// byStateFirst orders delegates by where they stand, keeping the order they
// came in among equals: a sort that is stable, so two sub-agents that
// finished together still read in the order they were sent out.
export const byStateFirst = <T,>(items: T[], status: (x: T) => DelegateStatus): T[] =>
  [...items].sort((a, b) => stateRank(status(a)) - stateRank(status(b)));

export type DelegateStatus = "running" | "queued" | "refused" | "failed" | "done";

// A host refusal names a call that never started; a failure is one that began
// and ended in error. A queued one has not begun at all: it waits for a slot,
// so saying it is running is what makes a batch look stuck.
export const delegateStatus = (running: boolean, tool: StateTool): DelegateStatus =>
  tool.queued !== undefined ? "queued" : running ? "running" : tool.refusalCode ? "refused" : toolFailed(tool) ? "failed" : "done";

export const delegateStatusLabel = (status: DelegateStatus): string =>
  status === "queued" ? t("subagent.state.queued") : status === "running" ? t("common.running") : status === "refused" ? t("subagent.state.not_run") : status === "failed" ? t("common.failed") : t("subagent.state.delivered");

/** What a waiting run waits for, in the reader's language. The reason is what
 *  makes the wait legible: "no slot left" and "another writer has the
 *  workspace" call for different patience. */
export const delegateQueueLabel = (cause: string | undefined): string =>
  cause === "slots" ? t("subagent.state.queued_slots")
  : cause === "writers" ? t("subagent.state.queued_writers")
  : cause === "claim" ? t("subagent.state.queued_claim")
  : t("subagent.state.queued");

// What the kernel's own record says about one run, as opposed to the card's
// reading above, which has only the progress stream to go on. A queued run is
// named by what waits it, so a reader knows which patience the wait needs.
export const delegateStateLabel = (state: SubagentState, cause?: string): string =>
  state === "queued" ? delegateQueueLabel(cause) : state === "running" ? t("common.running") : state === "completed" ? t("common.done_2") : state === "cancelled" ? t("common.cancelled") : state === "failed" ? t("common.failed") : t("common.interrupted");
