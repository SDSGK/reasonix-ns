import { useLayoutEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { currentStep, stepDone, stepLabel, type PlanStep } from "../state/session";
import {
  removePlanStep, stepIndent as indent, stepKeys as keys, useRemovedSteps, type PlanSteerPort,
} from "./PlanSteps";
import { StudioIcon } from "./StudioIcon";

export function Plan({ steps, shownElsewhere, paused, port }: {
  steps: PlanStep[]; shownElsewhere?: boolean; paused?: boolean; port?: PlanSteerPort;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<{ y: number; h: number } | null>(null);
  const removed = useRemovedSteps();
  const ids = keys(steps);
  const rows = steps.map((st, i) => ({ st, key: ids[i] })).filter((row) => !removed.has(row.key));
  const visible = rows.map((row) => row.st);
  const now = currentStep(visible);
  const done = visible.filter(stepDone).length;

  // The cursor is measured from the live row, so it survives text wrapping and
  // font changes that a fixed row height would get wrong. A removal changes the
  // rows, so the set of removed keys is a dependency too.
  useLayoutEffect(() => {
    const el = wrap.current?.querySelector<HTMLElement>('.s[data-now]');
    setCursor(el ? { y: el.offsetTop + 6, h: Math.max(0, el.offsetHeight - 11) } : null);
  }, [steps, removed, now]);

  // No plan is not an empty plan: a block reading "0 / 0 · 尚未制定" is a wall
  // to skip on every glance. The task tab is where "there is no plan yet" is
  // an answer worth a line. Removing the last step empties the same way.
  if (visible.length === 0) return null;
  // That same tab draws this list at full width while the rail is still up, so
  // the plan stands twice on one screen in two different hands — numbered with
  // a cursor here, dotted with a label there. The wide one is the reading, and
  // the rail has other things to say with the room.
  if (shownElsewhere) return null;

  return (
    <div className="block" data-b="plan">
      <div className="lbl">
        {t("common.plan")}
        <span className="c">
          {done} / {visible.length}
        </span>
      </div>
      <div className="prog2">
        <span className="track">
          <i style={{ width: `${Math.round((done / visible.length) * 100)}%` }} />
        </span>
      </div>
      <div className="planwrap" ref={wrap}>
        {cursor && <i className="cursor" style={{ height: cursor.h, transform: `translateY(${cursor.y}px)` }} />}
        <div className="plan" data-paused={paused ? "" : undefined}>
          {rows.map(({ st, key }, i) => (
            <div
              className="s"
              key={key}
              data-done={stepDone(st) ? "" : undefined}
              data-now={i === now ? "" : undefined}
              style={{ animationDelay: `${Math.min(i, 6) * 34}ms`, marginInlineStart: indent(st) }}
            >
              {/* The state is the shape: a dotted ring is not started, a
                  turning arc is in hand, a filled disc is done. It replaces the
                  ordinal, which was the number the model then cited back. */}
              <span
                className="b"
                aria-label={stepDone(st) ? t("common.done_2") : i === now ? t("plan.step.now") : t("plan.step.todo")}
              />
              {/* The strike is painted as a background so it can be drawn rather
                  than appear, and an inline box is what makes it repeat per line
                  — on the flex item itself a wrapped step gets one line struck. */}
              <span className="t">
                <span className="ln">{stepLabel(st)}</span>
              </span>
              {/* Done steps are history and the one in hand is running; only a
                  step still waiting its turn may be taken out of the plan. */}
              {port && !stepDone(st) && i !== now && <button type="button" className="act s-remove" data-action="plan.step-remove" data-target={key}
                aria-label={t("plan.step.remove")} title={t("plan.step.remove")}
                style={{ flex: "none", marginInlineStart: "auto" }}
                onClick={() => removePlanStep(key, st.text, port)}>
                <StudioIcon name="trash" />
              </button>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
