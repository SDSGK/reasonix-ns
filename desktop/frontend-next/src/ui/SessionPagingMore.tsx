// The "load more conversations" row at the foot of a paged project. Kept out
// of Workspaces.tsx so the rail's main view stays within the file budget.
import { t } from "../i18n";
import type { TreeWorkspace } from "../port/hub";

interface Props {
  ws: TreeWorkspace;
  paging: Record<string, "loading" | "failed">;
  pagedScope: boolean;
  hidden: number;
  remaining: number;
  atCap: boolean;
  onReveal: () => void;
  onMore: () => void;
}

export function SessionPagingMore({ ws, paging, pagedScope, hidden, remaining, atCap, onReveal, onMore }: Props) {
  if (!pagedScope || (hidden <= 0 && remaining <= 0)) return null;
  if (hidden === 0 && atCap) {
    return <small className="sessnote">{ws.countsComplete === false
      ? t("session.search_to_find_more_conversations")
      : t("session.n_older_conversations_use_search", { n: remaining })}</small>;
  }
  const phase = paging[ws.root];
  return (
    <button className="sessmore" disabled={phase === "loading"} data-action="session.more"
      onClick={() => { onReveal(); if (remaining > 0 && !atCap) onMore(); }}>
      {phase === "loading" ? t("session.loading")
        : phase === "failed" ? t("common.failed_to_load_retry")
          : t("session.load_more")}
    </button>
  );
}
