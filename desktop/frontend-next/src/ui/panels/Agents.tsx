import type { Item } from "../../state/session";
import { seconds } from "../../i18n/format";
import { shortArgs } from "../args";
import { t } from "../../i18n";
import { byStateFirst, delegateNames, delegateQueueLabel, delegateStatus, delegateStatusLabel, ranLabel, ranShort } from "../delegation";

import { agentsIn } from "./derive";
import { Grp, Row } from "./kit";
import { StudioIcon } from "../StudioIcon";

export type Task = Extract<Item, { t: "tool" }>;

// What a delegate is called: the brief the model wrote when the kernel said
// so, and the skill or tool that ran it otherwise. Two delegates of the same
// skill are told apart by the first, where the name says the same about both.
export const agentNames = (x: Task) =>
  delegateNames(x.tool.profile?.label, x.tool.profile?.name || shortArgs(x.tool.args ?? "") || "task");

// Same reason the file panel caps its rows: the rail reports, it does not
// enumerate. Running delegates come first — a finished one is history.
const SHOWN = 40;

export function Agents({ tasks, onOpen }: { tasks: Task[]; onOpen?: (taskId: string) => void }) {
  // A run that waits is not working, so it is not counted as one: a batch of
  // four where one works and three wait reads as one, not as four.
  const live = agentsIn(tasks.filter((x) => x.running && x.tool.queued === undefined));
  // Which rows the panel shows: every delegate that is still working, and the
  // most recent of the ones that are done — a long session keeps its newest
  // rows. A delegate that has not started or has broken is the one the reader
  // comes back to on purpose, so it is kept only if there is room.
  const working = tasks.filter((x) => x.running);
  const settled = tasks.filter((x) => !x.running);
  const kept = new Set(working);
  for (const x of [...settled].reverse()) {
    if (kept.size >= SHOWN) break;
    kept.add(x);
  }
  // What is running comes first, then what landed, then what broke.
  const shown = byStateFirst(tasks.filter((x) => kept.has(x)), (x) => delegateStatus(x.running, x.tool));
  // A session that has delegated nothing has nothing to say about delegates.
  if (tasks.length === 0) return null;

  return (
    <Grp id="agents" name={t("common.subagents")}>
      <Row
        k={t("subagent.count")}
        v={<span className={live ? "lk" : undefined}>{t("subagent.live_running_total_total", { live, total: agentsIn(tasks) })}</span>}
      />
      <div className="agents">
        {shown.map((x) => {
          const status = delegateStatus(x.running, x.tool);
          const names = agentNames(x);
          return (
          <div className="ag" key={x.id} data-status={status}>
            <i
              className="pip"
              data-settled={status === "done" ? "" : undefined}
              data-failed={status === "failed" || status === "refused" ? "" : undefined}
              style={x.running ? { background: "var(--net)", animation: "tick 1.6s ease-in-out infinite" } : undefined}
            />
            <span className="nm" title={names.full}>
              {names.title}
              {(x.tool.profile?.count ?? 1) > 1 && <b className="mult">×{x.tool.profile?.count}</b>}
            </span>
            {names.origin && <span className="lbl" title={names.origin}>{names.origin}</span>}
            {ranLabel(x.tool.profile) && <span className="ran" title={ranLabel(x.tool.profile)}>{ranShort(x.tool.profile)}</span>}
            <span className="rt" title={status === "failed" ? x.tool.err : undefined}>
              {status === "queued" ? delegateQueueLabel(x.tool.queued)
                : status === "done" && x.tool.durationMs ? `${delegateStatusLabel(status)} · ${seconds(x.tool.durationMs, 0)}`
                : delegateStatusLabel(status)}
            </span>
            {onOpen && (
              <button
                type="button"
                className="ag-open"
                data-action="agent.open"
                data-target={x.id}
                title={t("subagent.open_full_transcript")}
                aria-label={t("subagent.deck.open_full", { name: names.full })}
                onClick={() => onOpen(x.id)}
              >
                <StudioIcon name="chevron" />
              </button>
            )}
          </div>
          );
        })}
      </div>
    </Grp>
  );
}
