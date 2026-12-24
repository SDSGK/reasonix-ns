import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { tokens } from "../i18n/format";
import type { DeliveredFile } from "../port/workspace";
import { filesOfTool } from "./deliveryFiles";
import { DiffView } from "./cards/DiffView";
import { RollingNumber } from "./RollingNumber";
import type { Item } from "../state/session";
import { opensTurn } from "./blocks";

// One file a turn delivered. The last delivery of a path wins: an earlier edit
// of the same file is superseded by the later call's final state, so the list
// never shows a file twice or a stale diff.
export interface TurnDelivery {
  path: string;
  description?: string;
  added?: number;
  removed?: number;
  diff?: string;
  toolName: string;
}

// Where the turn's change count hovers: above the plan when there is one,
// otherwise directly above the input box. One decision for both Pane render sites.
export function changeRowAbovePlan(tab: string, hasPlan: boolean): boolean {
  return tab === "flow" && hasPlan;
}

// The current turn starts at the last user message and runs to the end of the
// transcript. A change is a writer call's own record of what it changed: either
// a present_files delivery, or a diff/count on an edit_file/write_file call.
// Reads and shell output that merely looks like a diff never count here.
// The extraction is shared with the transcript's delivery snapshots so the
// floating card and the frozen card can never disagree about a file.
export function deliveriesOf(items: readonly Item[]): TurnDelivery[] {
  let start = -1;
  for (let i = 0; i < items.length; i++) {
    // Must match the transcript's turn boundary: a steer/pending user item is
    // not a new turn. Counting one as the start drops the files this turn has
    // already changed, making the floating count snap back mid-turn.
    if (opensTurn(items[i])) start = i;
  }
  if (start < 0) return [];
  const byPath = new Map<string, TurnDelivery>();
  for (const item of items.slice(start)) {
    if (item.t !== "tool" || item.running || item.tool.err) continue;
    const tool = item.tool;
    for (const file of filesOfTool(tool) as DeliveredFile[]) {
      byPath.set(file.path, {
        path: file.path,
        description: file.description,
        added: file.added,
        removed: file.removed,
        diff: file.diff,
        toolName: tool.name,
      });
    }
  }
  return [...byPath.values()];
}

/** The floating "this turn" card above the input. It is shown only while a
 *  turn is running: the changes roll up as they happen, and the card lifts
 *  away when the turn ends, leaving the frozen delivery card in the transcript
 *  as the record. `running` is the gate; the next turn starts a fresh cycle.
 *  onOpenDiff hands a file's diff to the workbench when the reader wants it out
 *  of the way of the input. */
export function TurnDeliveries({ items, running = false, frozen = false, onOpenDiff }: {
  items: readonly Item[];
  running?: boolean;
  /** A finished turn's card stays bound to its reply in the transcript. */
  frozen?: boolean;
  onOpenDiff?: (path: string, diff: string) => void;
}) {
  const deliveries = deliveriesOf(items);
  const [open, setOpen] = useState(false);
  const [viewing, setViewing] = useState("");
  const root = useRef<HTMLDivElement>(null);
  // A click anywhere outside the card collapses it. The card is a transient
  // peek, not a dialog: opening it must not trap the reader in it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) {
        setOpen(false);
        setViewing("");
      }
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  if ((!running && !frozen) || deliveries.length === 0) return null;
  const up = deliveries.reduce((n, d) => n + (d.added ?? 0), 0);
  const down = deliveries.reduce((n, d) => n + (d.removed ?? 0), 0);
  const viewed = deliveries.find((d) => d.path === viewing && d.diff);
  return (
    <div className="turndeliver" ref={root} data-open={open || undefined} data-live={running ? "" : undefined} data-frozen={frozen ? "" : undefined} role={frozen ? undefined : "status"}>
      <button
        type="button"
        className="turndeliver-head"
        data-action="deliveries.toggle"
        aria-expanded={open}
        onClick={() => { setOpen((on) => !on); if (open) setViewing(""); }}
      >
        <b>
          {t("本次改动 · ")}<RollingNumber value={deliveries.length} format={(v) => tokens(v)} />{t(" 个文件")}
        </b>
        {(up > 0 || down > 0) && (
          <span className="turndeliver-io">
            <i data-io="up">+<RollingNumber value={up} format={(v) => tokens(v)} /></i>{" "}
            <i data-io="down">−<RollingNumber value={down} format={(v) => tokens(v)} /></i>
          </span>
        )}
        <span className="turndeliver-caret" aria-hidden>{open ? "▾" : "▸"}</span>
      </button>
      <div className="turndeliver-body" data-open={open || undefined}>
        <div className="turndeliver-body-inner">
          {/* The diff hovers above the list: picking a file keeps the list in
              place so the reader can step through changes without the panel
              jumping or leaving the conversation. */}
          {viewed?.diff && (
            <div className="turndeliver-diff">
              <div className="turndeliver-diff-bar">
                <span>{viewed.path}</span>
                <button
                  type="button"
                  className="turndeliver-diff-close"
                  aria-label={t("common.close")}
                  title={t("common.close")}
                  onClick={() => setViewing("")}
                >
                  ×
                </button>
                <button
                  type="button"
                  className="studio-galaxy-btn"
                  data-action="deliveries.open-in-workbench"
                  data-small="true"
                  title={t("在工作台打开改动")}
                  disabled={!onOpenDiff}
                  onClick={() => onOpenDiff?.(viewed.path, viewed.diff!)}
                >
                  {t("侧边栏打开")}
                </button>
              </div>
              <DiffView diff={viewed.diff} path={viewed.path} />
            </div>
          )}
          <ul className="turndeliver-list">
            {deliveries.map((d) => (
              <li key={d.path}>
                {d.diff ? (
                  <button
                    type="button"
                    className="turndeliver-file"
                    data-action="deliveries.view"
                    data-active={viewing === d.path || undefined}
                    title={t("查看 {path} 的改动", { path: d.path })}
                    onClick={() => setViewing(viewing === d.path ? "" : d.path)}
                  >
                    {d.path}
                  </button>
                ) : (
                  <span className="turndeliver-file">{d.path}</span>
                )}
                {(d.added !== undefined || d.removed !== undefined) && (
                  <span className="turndeliver-io">
                    <i data-io="up">+{tokens(d.added ?? 0)}</i> <i data-io="down">−{tokens(d.removed ?? 0)}</i>
                  </span>
                )}
              </li>
            ))}
            <li className="turndeliver-hint">{t("点击文件名查看改动")}</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
