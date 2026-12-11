// The "Recent" tab: conversations ordered by last activity, shown inline as a
// clickable list. This is deliberately not a search and not a dialog — the
// person switching to this tab wants the newest conversations, not a query.

import { useRef, type KeyboardEvent } from "react";
import { t } from "../i18n";
import type { HubPort, TreeSession, TreeWorkspace } from "../port/hub";
import type { RemoteHost } from "../port/remote";
import { SessionAge } from "./SessionAge";
import { StudioIcon } from "./StudioIcon";
import { useRecentSessions } from "./useRecentSessions";
import { TREE_PAGE } from "./treewindow";

interface Props {
  hub: HubPort;
  hosts: RemoteHost[];
  runs?: Record<string, { run: string; live: boolean }>;
  onPick: (host: string, workspace: TreeWorkspace, session: TreeSession) => Promise<void>;
}

export function RecentSessionList({ hub, hosts, runs = {}, onPick }: Props) {
  const list = useRecentSessions(hub);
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
      <div className="recent-inline-list" aria-busy={list.busy} data-busy={list.busy ? "" : undefined} onKeyDown={walkRows}>
        {list.busy && <p className="picknote" role="status">{t("session.reading_sessions")}</p>}
        {!list.busy && !list.error && !list.rows.length && <p className="pickempty">{t("common.nothing_matches")}</p>}
        {!list.busy && !list.error && list.rows.map(({ ws, session }, i) => [
          (i === 0 || isToday(list.rows[i - 1].session.lastActiveAt) !== isToday(session.lastActiveAt))
            && <p key={`g${session.path}`} className="recent-group">{t(isToday(session.lastActiveAt) ? "common.today" : "session.earlier")}</p>,
          <button key={session.path} className="pickrow recent-session" disabled={list.opening}
            data-action="session.open" data-target={session.path} aria-label={`${session.title || session.name} · ${ws.name}`}
            title={`${session.workspaceRoot || ws.root}\n${session.path}`} onClick={() => void pick(ws, session)}>
            <StudioIcon name="chat" />
            <span className="recent-session-text"><b>{session.title || session.name}</b><small>{ws.name} · {session.workspaceRoot || ws.root}</small></span>
            {session.runtimeId && (runs[session.runtimeId]?.run === "running" || runs[session.runtimeId]?.run === "halt")
              ? <span className="sessword" data-run={runs[session.runtimeId].run}>{t(runs[session.runtimeId].run === "running" ? "common.running" : "session.needs_you")}</span>
              : <SessionAge at={session.lastActiveAt} />}
          </button>,
        ])}
        {list.error && <><p className="picknote" role="alert">{list.error}</p><button className="pickgo" data-action="session.recent-retry" onClick={() => list.setRetry((n) => n + 1)}>{t("common.retry")}</button></>}
      </div>
      <div className="recent-inline-pages">
        <button data-action="session.recent-page" data-value="previous" disabled={list.busy || list.opening || list.offset === 0} onClick={list.pageBack}>{t("common.previous_page")}</button>
        <span className="recent-page">{t("session.page_n", { n: list.offset / TREE_PAGE + 1 })}</span>
        <button data-action="session.recent-page" data-value="next" disabled={list.busy || list.opening || !!list.error || list.remaining === 0} onClick={list.pageNext}>{t("common.next_page")}</button>
      </div>
    </div>
  );
}
