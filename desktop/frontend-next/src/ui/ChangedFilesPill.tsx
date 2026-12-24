import { useState } from "react";
import { plural, t } from "../i18n";
import { tokens } from "../i18n/format";
import type { WorkspaceChange } from "../port/workspace";
import type { SessionChanges } from "../state/sessionchanges";
import { RollingNumber } from "./RollingNumber";

export interface ChangeTotals {
  files: number;
  insertions: number;
  deletions: number;
  counted: boolean;
}

export function totalsOf(changes: readonly WorkspaceChange[]): ChangeTotals {
  let insertions = 0;
  let deletions = 0;
  let counted = false;
  for (const c of changes) {
    if (c.insertions !== undefined) {
      insertions += c.insertions;
      counted = true;
    }
    if (c.deletions !== undefined) {
      deletions += c.deletions;
      counted = true;
    }
  }
  return { files: changes.length, insertions, deletions, counted };
}

// The conversation's own changes, above the input. Hovering the pill opens a
// hoverable, scrollable preview of the files instead of expanding a view that
// covers the conversation; the workbench button in its corner opens the full
// changes on demand. When the kernel has sent this session's net (session-
// scoped, never inherited by a new pane) that is the count: it answers "what
// did THIS conversation change", not "what does the whole git work tree hold".
export function ChangedFilesPill({ changes, onOpen, session }: {
  changes: readonly WorkspaceChange[];
  onOpen: () => void;
  session?: SessionChanges | null;
}) {
  const [hover, setHover] = useState(false);
  const fromSession = !!session && session.files.length > 0;
  const sum: ChangeTotals = fromSession
    ? { files: session!.files.length, insertions: session!.added, deletions: session!.removed, counted: true }
    : totalsOf(changes);
  if (sum.files === 0) return null;
  const label = plural(sum.files, "composer.n_1_file_changed", "composer.n_files_changed", { n: tokens(sum.files) });
  const aria = sum.counted
    ? t("composer.label_up_lines_added_down", { label, up: sum.insertions, down: sum.deletions })
    : t("composer.label_open_file_changes", { label });
  // Session figures animate with the shared rolling number; the git fallback
  // stays plain text so a workspace with no session frames reads the same.
  const figure = (n: number, prefix: string) => fromSession
    ? <RollingNumber value={n} format={(v) => `${prefix}${tokens(v)}`} className="changedpill-num" />
    : <>{prefix}{tokens(n)}</>;

  const files = fromSession
    ? session!.files.map((f) => ({ path: f.path, added: f.added, removed: f.removed }))
    : changes.map((c) => ({ path: c.path, added: c.insertions, removed: c.deletions }));

  return (
    <div className="changedpill-row" data-source={fromSession ? "session" : "workspace"}
      onMouseLeave={() => setHover(false)}>
      <button
        className="changedpill"
        data-action="changes.open"
        aria-label={aria}
        title={t("composer.view_file_changes")}
        onClick={onOpen}
        onMouseEnter={() => setHover(true)}
        onFocus={() => setHover(true)}
      >
        <span>{label}</span>
        {sum.counted && (
          <>
            <i data-io="up">{figure(sum.insertions, "+")}</i>
            <i data-io="down">{figure(sum.deletions, "−")}</i>
          </>
        )}
      </button>
      {hover && (
        <div className="changedpill-pop" role="status">
          <div className="changedpill-pop-bar">
            <span>{t("本次改动的文件")}</span>
            <button
              type="button"
              className="studio-galaxy-btn"
              data-action="changes.open-in-workbench"
              data-small="true"
              title={t("在工作台打开改动")}
              onClick={onOpen}
            >
              {t("侧边栏打开")}
            </button>
          </div>
          <ul className="changedpill-pop-list">
            {files.map((f) => (
              <li key={f.path}>
                <span className="changedpill-pop-path" title={f.path}>{f.path}</span>
                {(f.added !== undefined || f.removed !== undefined) && (
                  <span className="changedpill-pop-io">
                    <i data-io="up">+{tokens(f.added ?? 0)}</i> <i data-io="down">−{tokens(f.removed ?? 0)}</i>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
