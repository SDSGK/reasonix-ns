import { useSyncExternalStore } from "react";
import { t } from "../i18n";
import { currentStep, stepDone, stepLabel, type PlanStep } from "../state/session";
import { RMark } from "./RMark";
import { StudioIcon } from "./StudioIcon";

/** The steer surface the plan views need. Declared here rather than importing
 *  AgentPort so the agreed `origin` option typechecks before port.ts widens
 *  AgentPort.steer (t02/main thread); an AgentPort is structurally assignable
 *  to this shape both before and after that widening. */
export interface PlanSteerPort {
  steer(text: string, opts?: { origin?: "host" }): Promise<unknown>;
  /** Drops the whole plan in the kernel so a reopened session keeps it gone. */
  clearPlan?(): Promise<unknown>;
}

// Keyed by text, not index: todo_write rewrites the whole list every call, and
// under index keys row one morphs into a different sentence instead of the old
// row leaving and a new one arriving. Duplicates get a suffix so React still
// sees one key per row.
export function stepKeys(steps: PlanStep[]): string[] {
  const seen = new Map<string, number>();
  return steps.map((s) => {
    const n = (seen.get(s.text) ?? 0) + 1;
    seen.set(s.text, n);
    return n === 1 ? s.text : `${s.text}#${n}`;
  });
}

export const stepIndent = (s: PlanStep) => (s.level ? Math.min(s.level, 4) * 12 : undefined);

// Removal lives outside React because the rail card (Plan) and the peek/card
// (PlanSteps) are two views over one s.plan: a step taken out in either must
// leave both, and a second click must not send the notice twice. The identity
// is a stepKeys string — both views receive the same steps, so they agree.
let removed: ReadonlySet<string> = new Set<string>();
const listeners = new Set<() => void>();
const snapshot = () => removed;
const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

/** The step keys the local views have taken out. */
export function useRemovedSteps(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

// A batch removal (selecting several steps in a row) must not fill the model's
// queue with one steer per click. Collect removals in a short window and send
// one combined notice; local views still update immediately on every click.
const REMOVE_NOTICE_MS = 800;
let pendingTexts: string[] = [];
let pendingPort: PlanSteerPort | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;

function flushRemovalNotice(): void {
  pendingTimer = null;
  const texts = pendingTexts;
  const port = pendingPort;
  pendingTexts = [];
  pendingPort = null;
  if (!port || texts.length === 0) return;
  const notice = texts.length === 1
    ? t("plan.step.removed_notice", { step: texts[0] })
    : t("plan.steps.removed_notice", { n: texts.length, steps: texts.join("、") });
  void Promise.resolve(port.steer(notice, { origin: "host" })).catch(() => {});
}

/** Take one step out of both plan views and tell the model quietly. Idempotent
 *  by key: the sibling view or a double click never produces a second notice.
 *  The notice goes straight to steer — never through useSubmit — so no user
 *  row is added to the transcript and no draft is touched. */
export function removePlanStep(key: string, text: string, port?: PlanSteerPort): void {
  if (removed.has(key)) return;
  removed = new Set(removed).add(key);
  for (const fn of listeners) fn();
  if (!port) return;
  pendingTexts.push(text);
  pendingPort = port;
  if (pendingTimer !== null) clearTimeout(pendingTimer);
  pendingTimer = setTimeout(flushRemovalNotice, REMOVE_NOTICE_MS);
}

/** Hide every step at once when the person clears the plan. Both plan views
 *  drop the rows immediately; the kernel clear is the caller's job. */
export function clearPlanSteps(keys: readonly string[]): void {
  if (keys.length === 0) return;
  let changed = false;
  const next = new Set(removed);
  for (const key of keys) if (!next.has(key)) { next.add(key); changed = true; }
  if (!changed) return;
  removed = next;
  for (const fn of listeners) fn();
}

/** Test seam: clear local removals between cases. */
export function resetRemovedSteps(): void {
  if (pendingTimer !== null) clearTimeout(pendingTimer);
  pendingTimer = null;
  pendingTexts = [];
  pendingPort = null;
  if (removed.size === 0) return;
  removed = new Set<string>();
  for (const fn of listeners) fn();
}

type Mark = "done" | "now" | "todo";

/** How the list is moving: a proposal has not started, so every row is numbered
 *  whatever status the seed gives it; a step in hand turns while the run moves,
 *  is ringed while it waits on a person, and is only emphasised otherwise. */
export type StepsState = "proposed" | "moving" | "waiting" | "still";

export function PlanSteps({ steps, state, port }: { steps: PlanStep[]; state: StepsState; port?: PlanSteerPort }) {
  const removed = useRemovedSteps();
  const keys = stepKeys(steps);
  const rows = steps.map((st, i) => ({ st, key: keys[i] })).filter((row) => !removed.has(row.key));
  if (rows.length === 0) return null;
  const proposed = state === "proposed";
  const now = proposed ? -1 : currentStep(rows.map((r) => r.st));
  return (
    <ol className="plan-steps" data-state={state}>
      {rows.map(({ st, key }, i) => {
        const mark: Mark = proposed ? "todo" : stepDone(st) ? "done" : i === now ? "now" : "todo";
        return (
          <li key={key} className="plan-step" data-state={mark} style={{ marginInlineStart: stepIndent(st) }}>
            <span className="plan-step-mark" aria-label={mark === "done" ? t("plan.step.done") : mark === "now" ? t("plan.step.now") : t("plan.step.todo")}>
              {mark === "done" ? <StudioIcon name="check" /> : mark === "now" && state === "moving" ? <RMark className="plan-spin" />
                : mark === "now" && state === "waiting" ? null : i + 1}
            </span>
            <span className="plan-step-text">{proposed ? st.text : stepLabel(st)}</span>
            {/* Only a step still waiting its turn can be dropped. A finished
                step is part of what happened, and the one in hand is running;
                removing either would rewrite history mid-flight. */}
            {port && mark === "todo" && <button type="button" className="act plan-step-remove" data-action="plan.step-remove" data-target={key}
              aria-label={t("plan.step.remove")} title={t("plan.step.remove")}
              style={{ flex: "none", padding: "0 4px", marginInlineStart: "auto" }}
              onClick={() => removePlanStep(key, st.text, port)}>
              <StudioIcon name="trash" />
            </button>}
          </li>
        );
      })}
    </ol>
  );
}

/** The ordinal a person reads for where the plan stands: the step in hand, or
 *  the next one to start. */
export function stepOrdinal(steps: PlanStep[]): number {
  const now = currentStep(steps);
  if (now >= 0) return now + 1;
  return Math.min(steps.filter(stepDone).length + 1, steps.length);
}
