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

// The conversation's own changes, above the input. When the kernel has sent
// this session's net (session-scoped, never inherited by a new pane) that is
// the count: it answers "what did THIS conversation change", not "what does
// the whole git work tree hold". Until such a frame arrives, the workspace
// list keeps the pill from reading as empty on an open session.
export function ChangedFilesPill({ changes, onOpen, session }: {
  changes: readonly WorkspaceChange[];
  onOpen: () => void;
  session?: SessionChanges | null;
}) {
  const fromSession = !!session && session.files.length > 0;
  const sum: ChangeTotals = fromSession
    ? { files: session!.files.length, insertions: session!.added, deletions: session!.removed, counted: true }
    : totalsOf(changes);
  if (sum.files === 0) return null;
  const label = plural(sum.files, "composer.n_1_file_changed", "composer.n_files_changed", { n: tokens(sum.files) });
  const aria = sum.counted
    ? t("composer.label_up_lines_added_down", { label, up: sum.insertions, down: sum.deletions })
    : t("composer.label_open_file_changes", { label });
  // The hover hint carries the same figures as the pill, so a reader can read
  // the net (files, added, removed) without opening the changes panel.
  const hint = sum.counted
    ? t("composer.changes_hover_net", { label, up: tokens(sum.insertions), down: tokens(sum.deletions) })
    : aria;
  // Session figures animate with the shared rolling number; the git fallback
  // stays plain text so a workspace with no session frames reads the same.
  const figure = (n: number, prefix: string) => fromSession
    ? <RollingNumber value={n} format={(v) => `${prefix}${tokens(v)}`} className="changedpill-num" />
    : <>{prefix}{tokens(n)}</>;
  return (
    <div className="changedpill-row" data-source={fromSession ? "session" : "workspace"}>
      <button className="changedpill" data-action="changes.open" aria-label={aria} title={hint} onClick={onOpen}>
        <span>{label}</span>
        {sum.counted && (
          <>
            <i data-io="up">{figure(sum.insertions, "+")}</i>
            <i data-io="down">{figure(sum.deletions, "−")}</i>
          </>
        )}
      </button>
    </div>
  );
}
