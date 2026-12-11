// The data behind "recent sessions", shared by the dialog and the inline tab.
// Both present the same rows in the same order (last activity first); only the
// chrome around them differs. Keeping the read here means the two cannot drift
// on paging, remote hosts or the legacy-session filter.

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { t } from "../i18n";
import { reason } from "../i18n/kernel";
import type { HubPort, TreeSession, TreeWorkspace } from "../port/hub";
import { hidesLegacySessions, onHidesLegacySessionsChange } from "../state/prefs";
import { TREE_PAGE } from "./treewindow";

export interface RecentRow {
  ws: TreeWorkspace;
  session: TreeSession;
}

export function useRecentSessions(hub: HubPort) {
  const hideLegacy = useSyncExternalStore(onHidesLegacySessionsChange, hidesLegacySessions, hidesLegacySessions);
  const [host, setHost] = useState("");
  const [offset, setOffset] = useState(0);
  const [tree, setTree] = useState<TreeWorkspace[] | null>(null);
  const [busy, setBusy] = useState(true);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => hub.onTreeChanged(() => setRetry((n) => n + 1)), [hub]);
  useEffect(() => {
    let stale = false;
    setBusy(true);
    setError("");
    const window = { order: "recent" as const, scope: "active" as const, limit: TREE_PAGE, offset, q: "", hideLegacy };
    const read = host ? hub.remoteTree(host, window) : hub.tree(window);
    void read.then((next) => {
      if (stale) return;
      if (next?.some((ws) => ws.recentOffset !== offset)) throw new Error(t("session.this_environment_does_not_support"));
      setTree(next ?? []);
    }).catch((e: unknown) => { if (!stale) setError(reason(e)); })
      .finally(() => { if (!stale) setBusy(false); });
    return () => { stale = true; };
  }, [hub, host, offset, hideLegacy, retry]);

  const rows = useMemo<RecentRow[]>(() => (tree ?? [])
    .flatMap((ws) => ws.sessions.map((session) => ({ ws, session })))
    .sort((a, b) => (b.session.lastActiveAt ?? 0) - (a.session.lastActiveAt ?? 0)
      || (a.session.path < b.session.path ? -1 : a.session.path > b.session.path ? 1 : 0)), [tree]);
  const remaining = (tree ?? []).reduce((n, ws) => n + (ws.remaining ?? 0), 0);

  const pageBack = () => setOffset((n) => Math.max(0, n - TREE_PAGE));
  const pageNext = () => setOffset((n) => n + TREE_PAGE);
  const switchHost = (next: string) => { setHost(next); setOffset(0); };

  return {
    host, setHost: switchHost, offset, rows, tree,
    busy, opening, setOpening, error, setError, retry, setRetry,
    remaining, pageBack, pageNext,
  };
}
