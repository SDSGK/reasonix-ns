// The data behind "recent sessions", shared by the dialog and the inline tab.
// Both present the same rows; only the chrome around them differs. Keeping the
// read here means the two cannot drift on ordering or the legacy-session filter.
//
// Ordering is a front-end concern: the kernel's tree knows how a turn ended
// (outcome) but not whether a conversation is running right now — that only
// lives in the window's `runs`. So the loader asks the kernel for one bounded
// window (a week by default) and sorts by attention here, where both facts are
// available. Loading history widens the window rather than paginating a list
// that the frontend reorders anyway.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { reason } from "../i18n/kernel";
import type { HubPort, TreeSession, TreeWorkspace } from "../port/hub";
import { hidesLegacySessions, onHidesLegacySessionsChange } from "../state/prefs";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export interface RecentRow {
  ws: TreeWorkspace;
  session: TreeSession;
}

/** How loudly a recent conversation is asking for attention, highest first. */
export type RecentAttention = "running" | "awaiting" | "failed" | "settled";

/** Reads the live run state into one attention rank.
 *
 *  Only what is happening now counts. A saved outcome belongs to a turn that
 *  ended: reading it here painted every settled conversation green and left
 *  old "awaiting" marks glowing long after anyone could answer them. A session
 *  with no live runtime has no current state to show, whatever its history. */
export function attentionOf(session: TreeSession, runs: Record<string, { run: string; live: boolean }>): RecentAttention {
  const run = session.runtimeId ? runs[session.runtimeId]?.run : undefined;
  if (run === "running") return "running";
  if (run === "halt") return "awaiting";
  return "settled";
}

const ATTENTION_RANK: Record<RecentAttention, number> = { running: 0, awaiting: 1, failed: 2, settled: 3 };

export interface RecentCounts {
  running: number;
  awaiting: number;
  failed: number;
}

export function useRecentSessions(hub: HubPort, runs: Record<string, { run: string; live: boolean }> = {}) {
  const hideLegacy = useSyncExternalStore(onHidesLegacySessionsChange, hidesLegacySessions, hidesLegacySessions);
  const [host, setHost] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [tree, setTree] = useState<TreeWorkspace[] | null>(null);
  const [busy, setBusy] = useState(true);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  // A tree change only refreshes data; it must not tear the list down. Keep a
  // separate revision so the read runs without flipping `busy` (which swaps
  // every row for a spinner). The rows are keyed by session path in the view,
  // so a quiet setTree updates just the conversations that changed.
  const [refresh, setRefresh] = useState(0);
  const loaded = useRef(false);

  useEffect(() => hub.onTreeChanged(() => setRefresh((n) => n + 1)), [hub]);
  useEffect(() => {
    let stale = false;
    // Only the very first read shows a spinner. Later reads — a tree change, a
    // new host, wider history — arrive behind the rows already on screen.
    if (!loaded.current) setBusy(true);
    setError("");
    // A bounded window keeps the first read small. limit=0 asks the kernel for
    // every row inside the window so the attention sort is global; history
    // widens `since` rather than paginating an already-sorted list.
    const since = showHistory ? 0 : Date.now() - WEEK_MS;
    const window = { order: "recent" as const, scope: "active" as const, limit: 0, since, q: "", hideLegacy };
    const read = host ? hub.remoteTree(host, window) : hub.tree(window);
    void read.then((next) => {
      if (stale) return;
      loaded.current = true;
      setTree(next ?? []);
    }).catch((e: unknown) => { if (!stale) setError(reason(e)); })
      .finally(() => { if (!stale) setBusy(false); });
    return () => { stale = true; };
  }, [hub, host, showHistory, hideLegacy, retry, refresh]);

  const rows = useMemo<RecentRow[]>(() => (tree ?? [])
    .flatMap((ws) => ws.sessions.map((session) => ({ ws, session })))
    .sort((a, b) => {
      const attention = ATTENTION_RANK[attentionOf(a.session, runs)] - ATTENTION_RANK[attentionOf(b.session, runs)];
      if (attention) return attention;
      return (b.session.lastActiveAt ?? 0) - (a.session.lastActiveAt ?? 0)
        || (a.session.path < b.session.path ? -1 : a.session.path > b.session.path ? 1 : 0);
    }), [tree, runs]);

  const counts = useMemo<RecentCounts>(() => {
    const out = { running: 0, awaiting: 0, failed: 0 };
    for (const row of rows) {
      const attention = attentionOf(row.session, runs);
      if (attention === "running") out.running++;
      else if (attention === "awaiting") out.awaiting++;
      else if (attention === "failed") out.failed++;
    }
    return out;
  }, [rows, runs]);

  const switchHost = (next: string) => { setHost(next); setShowHistory(false); };

  return {
    host, setHost: switchHost, showHistory, setShowHistory, rows, tree, counts,
    busy, opening, setOpening, error, setError, retry, setRetry,
  };
}
