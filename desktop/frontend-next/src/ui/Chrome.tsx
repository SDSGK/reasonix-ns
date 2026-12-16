import { StudioIcon } from "./StudioIcon";
import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { host as hostBridge } from "../port/host";
import { requestLeaveAgent, useAgentCrumb } from "./agentCrumb";
import { toggleAgentDeck, useSubagentRuns } from "./agentRail";
import { toggleSidePanel, useSidePanelOpen } from "./sideOpen";
import { AgentAvatar } from "./cards/SubagentGroup";
import type { HubPort } from "../port/hub";
import type { AccountState, AgentPort, SessionStatus, WorkspaceInfo } from "../port/port";
import { DeviceBar } from "./DeviceBar";
import { useDismiss } from "./dismiss";
import { useFolded } from "./usefold";
import { ariaChord, chord } from "./keys";
import { PhonePop } from "./PhonePop";
import { ViewSwitch } from "./ViewSwitch";
import { TooltipButton } from "./TooltipButton";
import { workspaceDirectoryDescription } from "./workspaceDirectory";
import { WindowControls, zoomOnTitleBar } from "./WindowControls";
import type { PaneView } from "../state/paneview";
import { useReachable, useViewer } from "../state/viewer";
import { useProjectAliases } from "./projectAlias";

const base = (p: string) => p.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || p;
// The filename is a timestamp and a model ref — true, and useless to read. The
// title from /sessions is always present once the turn is on disk: a generated
// one when it is ready, the first message truncated until then.
const sessionName = (title?: string, p?: string) =>
  title?.trim() || (p ? base(p).replace(/\.jsonl$/, "") : t("common.new_session"));

interface Props {
  // Set when the focused pane is driven from another machine, naming it.
  host?: string;
  // Null while the window has no pane: the chrome still draws, and the few
  // controls that need a session simply do nothing until one is focused.
  port: AgentPort | null;
  status: SessionStatus | null;
  workspace: WorkspaceInfo | null;
  title?: string;
  steer: number;
  account: AccountState | null;
  theme: string;
  onTheme: () => void;
  onFind: () => void;
  // The focused pane's view, and what the switch needs to draw itself.
  view: PaneView;
  rows: number;
  surfaces: number;
  onView: (to: PaneView) => void;
  // The window's port, for what belongs to the window rather than a pane.
  hub?: HubPort;
  onError?: (e: unknown) => void;
  // The focused pane's own name: the badge names that session's sub-agents,
  // and not the ones a session the reader has left behind.
  scope?: string;
}
export function Chrome({ port, status, workspace: ws, title, steer, account, host, theme, onTheme, onFind, view, rows, surfaces, onView, hub, onError, scope = "" }: Props) {
  const root = status?.workspaceRoot || status?.cwd || "";
  // The sidebar renames a project with an alias; the breadcrumb must follow
  // that name, with the folder it lives in beside it. Without an alias the
  // folder name alone is the whole story.
  const aliases = useProjectAliases();
  const folderName = root ? base(root) : "";
  const alias = root ? aliases[root] : undefined;
  const project = alias ? `${alias}（${folderName || "—"}）` : folderName || "—";
  // The sub-agent the reader is inside, named by the pane that shows it.
  const crumb = useAgentCrumb();
  // The focused pane's delegate summary, which the badge names.
  // The badge used to count a local, inferred rail whose phase table was
  // never filled — it said "done" while every run was still working. Read the
  // same kernel run list the deck shows, so the two can never disagree.
  const runs = useSubagentRuns(scope);
  const agentTotal = runs.length;
  const agentRunning = runs.filter((r) => r.state === "running" || r.state === "queued").length;
  // The folder mark opens the project itself. Only a shell that can enter a
  // folder offers it, and only once a pane names where that folder is; a
  // pane driven from another machine names a path this shell cannot enter,
  // so the mark stays disabled there. The kernel is still the one that
  // answers where the folder lives.
  const canOpenProject = !!hub && root !== "" && !host && hostBridge().opensFolders();
  const openProject = () => {
    if (hub && root) void hub.openWorkspace(root).catch((e) => onError?.(e));
  };

  const phone = useFolded("phone");
  const gathered = useFolded("bar") || phone;
  const device = useViewer();
  const reachable = useReachable();
  // Whether the side conversation's panel stands open in the pane in front.
  const sideOpen = useSidePanelOpen(scope);
  const [more, setMore] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const shut = useCallback(() => setMore(false), []);
  useDismiss(more && gathered, group, shut);
  const trigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    // Escape leaves focus on a control that has just been hidden; give it back to the button that opened it.
    const at = document.activeElement;
    const lost = !at || at === document.body || !!document.getElementById("chrome-fold")?.contains(at);
    if (wasOpen.current && !more && lost) trigger.current?.focus();
    wasOpen.current = more;
  }, [more]);

  return (
    <>
    {hub && <DeviceBar hub={hub} />}
    <div className="chrome" onDoubleClick={zoomOnTitleBar}>

      <div className="crumb">
        <span className="crumb-context">
          <button
            type="button"
            className="crumb-folder"
            data-action="chrome.open-project"
            aria-label={t("app.open_project_folder")}
            title={t("app.open_project_folder")}
            disabled={!canOpenProject}
            onClick={openProject}
          >
            <StudioIcon name="folder" />
          </button>
          <span className="crumb-proj" title={root}>
            {project}
          </span>
          {ws?.isolated && ws.current === root && <span className="isolab" title={`${workspaceDirectoryDescription(true)}\n${root}`}>
            {t("common.isolated_worktree")}
          </span>}
          <span className="isolab hostlab" hidden={!host}>
            {host}
          </span>
          <span className="crumbsep">/</span>
        </span>
        <b title={status?.sessionPath}>{sessionName(title, status?.sessionPath)}</b>
        {crumb && (
          <>
            <span className="crumbsep" aria-hidden="true">/</span>
            {/* The agent's own mark beside its name: the breadcrumb says which
                sub-agent the reader is inside, and the mark says it is one. */}
            <span className="crumb-agent" title={crumb.name}>
              <AgentAvatar name={crumb.name} />
              <span className="crumb-agent-name">{crumb.name}</span>
            </span>
            <button type="button" className="crumb-back" data-action="chrome.leave-agent" onClick={() => requestLeaveAgent(crumb.ref)}>{t("common.back")}</button>
          </>
        )}
        {agentTotal > 0 && (
          <button
            type="button"
            className="agentrail-badge"
            data-action="agentrail.badge"
            title={t("查看本会话的子智能体")}
            onClick={() => toggleAgentDeck(scope)}
          >
            <span aria-hidden="true">⏱</span>
            {/* One short, unbreakable line: the full state breakdown lives in
                the deck this opens, so the crumb never wraps under long titles. */}
            <b>{t("{n} 个子智能体", { n: agentTotal })}</b>
            {agentRunning > 0 && <span className="agentrail-live">{agentRunning}</span>}
          </button>
        )}
        {phone && device && (
          <span className="crumb-sub" data-state={!reachable ? "down" : status?.running ? "run" : "ok"}>
            <i aria-hidden="true" />
            {!reachable
              ? t("remote.machine_disconnected", { machine: device.machine })
              : status?.running
                ? t("remote.running_on_machine", { machine: device.machine })
                : `${device.machine} · ${project}`}
          </span>
        )}
      </div>

      <span className="badge" hidden={steer === 0}>
        {t("app.queued")} <b>{steer}</b>
      </span>

      <div className="r" ref={group}>
        {gathered && (
          <button ref={trigger} className="thbtn r-more" data-action="chrome.more" aria-haspopup="true" aria-controls="chrome-fold" aria-expanded={more} aria-label={t("common.more")} onClick={() => setMore((v) => !v)}>
            <StudioIcon name="more" />
          </button>
        )}
        <div className="r-fold" id="chrome-fold" data-open={more ? "" : undefined}>
        {port && (
          <TooltipButton
            className="thbtn find-action"
            data-action="transcript.find"
            data-value="open"
            onClick={onFind}
            aria-label={t("common.find_in_this_conversation")}
            aria-keyshortcuts={ariaChord("f")}
            title={t("common.find_in_this_conversation")} shortcut={chord("F")}
          >
            <StudioIcon name="search" />
          </TooltipButton>
        )}
        {port && (
          <TooltipButton
            className="thbtn side-entry"
            data-action="side.toggle"
            aria-label={t("composer.side_question")}
            aria-pressed={sideOpen}
            onClick={() => toggleSidePanel(scope)}
            title={t("composer.side_question")}
          >
            <StudioIcon name="chat" />
          </TooltipButton>
        )}
        {hub && onError && <PhonePop hub={hub} />}
        <TooltipButton
          className="thbtn theme-toggle"
          data-action="appearance.theme"
          onClick={onTheme}
          aria-label={theme === "dark" ? t("app.switch_to_light_theme") : t("app.switch_to_dark_theme")}
          title={theme === "dark" ? t("app.switch_to_light_theme") : t("app.switch_to_dark_theme")}
        >
          {theme === "dark" ? (
            <StudioIcon name="sun" />
          ) : (
            <StudioIcon name="moon" />
          )}
        </TooltipButton>
        {port && <ViewSwitch view={view} rows={rows} surfaces={surfaces} onView={onView} />}
        </div>
        <span className="account-presence" title={account?.signedIn ? account.user?.label : t("common.not_signed_in")} />
        <WindowControls />
      </div>
    </div>
    </>
  );
}
