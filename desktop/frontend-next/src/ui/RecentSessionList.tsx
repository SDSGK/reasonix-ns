// The "Recent" tab: conversations ordered by how loudly they ask for attention
// (running, needs you, failed), then by last activity. Shown inline as a
// clickable list, not a search — the person wants the conversations that need
// them, newest among the rest. Row motion is the same .sessrow language the
// project tree uses, so the state reads identically in both places.

import { useRef, type KeyboardEvent } from "react";
import { t } from "../i18n";
import type { HubPort, TreeSession, TreeWorkspace } from "../port/hub";
import type { RemoteHost } from "../port/remote";
import { useProjectAliases } from "./projectAlias";
import { SessionAge } from "./SessionAge";
import { StudioIcon } from "./StudioIcon";
import { attentionOf, useRecentSessions } from "./useRecentSessions";

interface Props {
  hub: HubPort;
  hosts: RemoteHost[];
  runs?: Record<string, { run: string; live: boolean }>;
  onPick: (host: string, workspace: TreeWorkspace, session: TreeSession) => Promise<void>;
}

/** One count chip; colour comes from the same attention rank as its rows. */
function CountChip({ attention, n }: { attention: "running" | "awaiting" | "failed"; n: number }) {
  if (!n) return null;
  const label = attention === "running" ? t("session.recent_running_n", { n })
    : attention === "awaiting" ? t("session.recent_awaiting_n", { n })
      : t("session.recent_failed_n", { n });
  return <span className="recent-count" data-count={attention}>
    <i className="recent-count-dot" aria-hidden="true" />{label}
  </span>;
}

export function RecentSessionList({ hub, hosts, runs = {}, onPick }: Props) {
  const list = useRecentSessions(hub, runs);
  const aliases = useProjectAliases();
  const box = useRef<HTMLDivElement>(null);
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const isToday = (at?: number) => !!at && at >= startOfToday;

  const walkRows = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>(".recent-session:not(:disabled)") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    if (event.key === "ArrowDown") all[Math.min(at + 1, all.length - 1)].focus();
    else if (at > 0) all[at - 1].focus();
  };

  const pick = async (ws: TreeWorkspace, session: TreeSession) => {
    list.setOpening(true);
    list.setError("");
    try {
      await onPick(list.host, ws, session);
    } catch (e) {
      list.setError(String(e));
    } finally {
      list.setOpening(false);
    }
  };

  const shownCounts = list.counts.running + list.counts.awaiting + list.counts.failed;

  return (
    <div className="recent-inline" ref={box}>
      {hosts.some((host) => !host.disabled) && (
        <div className="recent-inline-head">
          <select className="recent-machine" data-action="session.recent-environment" aria-label={t("session.where_it_runs")} value={list.host} onChange={(ev) => list.setHost(ev.target.value)}>
            <option value="">{t("session.this_machine")}</option>
            {hosts.filter((host) => !host.disabled).map((host) => <option key={host.name} value={host.name}>{host.name}</option>)}
          </select>
        </div>
      )}
      {shownCounts > 0 && <div className="recent-counts" aria-label={t("session.recent_attention")}>
        <CountChip attention="running" n={list.counts.running} />
        <CountChip attention="awaiting" n={list.counts.awaiting} />
        <CountChip attention="failed" n={list.counts.failed} />
      </div>}
      <div className="recent-inline-list" aria-busy={list.busy} data-busy={list.busy ? "" : undefined} onKeyDown={walkRows}>
        {list.busy && <p className="picknote recent-loading" role="status"><i className="recent-spinner" aria-hidden="true" />{t("session.reading_sessions")}</p>}
        {!list.busy && !list.error && !list.rows.length && <p className="pickempty">{t("common.nothing_matches")}</p>}
        {!list.busy && !list.error && list.rows.map(({ ws, session }, i) => {
          const attention = attentionOf(session, runs);
          // Only a live "needs you" gets a colour. Finished conversations are
          // plain rows: painting every settled session green made the whole
          // history glow and drowned out the one that needs attention.
          const outcome = attention === "awaiting" ? "awaiting" : undefined;
          const root = session.workspaceRoot || ws.root;
          // The person's own project name leads; the disk folder is shown as
          // the secondary hint, and the full path lives in the hover title.
          const project = aliases[root] || ws.name;
          return [
            (i === 0 || isToday(list.rows[i - 1].session.lastActiveAt) !== isToday(session.lastActiveAt))
              && <p key={`g${session.path}`} className="recent-group">{t(isToday(session.lastActiveAt) ? "common.today" : "session.earlier")}</p>,
            <button key={session.path} className="pickrow recent-session sessrow" disabled={list.opening}
              data-action="session.open" data-target={session.path} aria-label={`${session.title || session.name} · ${project}`}
              title={`${root}\n${session.path}`} onClick={() => void pick(ws, session)}
              data-run={attention === "running" ? "running" : undefined}
              data-outcome={outcome}>
              <StudioIcon name="chat" />
              <span className="recent-session-text"><b>{session.title || session.name}</b><small>{project}{project !== ws.name ? ` · ${ws.name}` : ""}</small></span>
              {attention === "running" || attention === "awaiting"
                ? <span className="sessword" data-run={attention === "running" ? "running" : "halt"}>{t(attention === "running" ? "running" : "session.needs_you")}</span>
                : <SessionAge at={session.lastActiveAt} />}
            </button>,
          ];
        })}
        {list.error && <><p className="picknote" role="alert">{list.error}</p><button className="pickgo" data-action="session.recent-retry" onClick={() => list.setRetry((n) => n + 1)}>{t("common.retry")}</button></>}
      </div>
      {!list.showHistory && !list.busy && !list.error && list.rows.length > 0
        && <div className="recent-inline-pages">
          <button className="pickgo recent-load-more" data-action="session.load-history" aria-label={t("session.load_more")}
            title={t("session.load_more")} onClick={() => list.setShowHistory(true)}>
            <span className="recent-load-dots" aria-hidden="true">....</span>
            <span className="recent-load-label" aria-hidden="true">{t("session.load_more")}</span>
          </button>
        </div>}
    </div>
  );
}
