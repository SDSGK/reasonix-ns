import { FEEDBACK_RETIRED } from "../feedbackchannel";
import { SidebarTools } from "./SidebarTools";
import { FeedbackBadge, feedbackEntryTab } from "./feedbackentry";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t } from "../i18n";
import logoWordmark from "../assets/logo-wordmark.svg";
import type { ApprovalMode } from "../port/port";
import type { HubPort, RuntimeView, TreeSession, TreeWorkspace } from "../port/hub";
import { workspaceContains } from "../port/hub";
import type { RemoteHost } from "../port/remote";
import type { Adder } from "./addws";
import { ContentMatches } from "./ContentMatches";
import { SECTION_NAME, SETTINGS } from "./prefsnav";
import { RailSearch } from "./railsearch";
import { RemoteHosts, remoteProjectKey, remoteWorkspaces } from "./RemoteHosts";
import { remoteProjects } from "./remoteProjects";
import { StudioIcon } from "./StudioIcon";
import { UpdateNotice } from "./UpdateNotice";
import { useHiddenHosts } from "../state/remotehide";
import { useSidebarFolds } from "../state/sidebarFolds";
import { chord } from "./keys";
import { Palette, type Command } from "./Palette";
import { Workspaces } from "./Workspaces";
import { OpenProject } from "./OpenProject";
import type { TreePaging, TreeView } from "./treewindow";
import { useFileDrop } from "./filedrop";
import { sidebarFileTree, type SidebarView } from "./ProjectsHeader";
import { AddWorkspaceDialog } from "./AddWorkspaceDialog";
import type { PaneView } from "../state/paneview";
import { RecentSessionList } from "./RecentSessionList";
import { sessionRuntime, type SessionScope } from "./sessionScope";
import { RailFilterContext } from "./railfilter";
import { SessionFilter } from "./SessionFilter";

interface Props {
  hub: HubPort;
  // Collapsed, the column keeps its scroll position and its folds; inert is the
  // other half of that — a column nobody can see must not be reachable by Tab.
  collapsed: boolean;
  navShown: boolean;
  tree: TreeWorkspace[];
  treeRead: boolean;
  answered?: TreeView | null;
  runtimes: RuntimeView[];
  runs: Record<string, { run: string; live: boolean }>;
  active: string;
  // Where a new session lands, and the row the tree marks as focused. The window
  // decides it from the focused pane, so it arrives rather than being derived.
  activeWorkspace: TreeWorkspace | undefined;
  liveIds: (ids: string[]) => string[];
  listedIds?: (ids: string[]) => string[];
  // Pins outlive this column — archiving a session drops one — so the set is the
  // window's and only the toggle comes down here.
  pinned: Set<string>;
  onPin: (path: string) => void;
  remotes: RemoteHost[] | null;
  remoteTrees: Record<string, TreeWorkspace[] | null>;
  reloadRemotes: () => Promise<void>;
  reloadRemoteTrees: () => Promise<void>;
  readRemoteTree: (host: string) => Promise<void>;
  reloadTree: () => Promise<void>;
  retryTree?: () => Promise<void>;
  paging: TreePaging;
  adder: Adder;
  opening?: string;
  onOpen: (req: { root?: string; sessionPath?: string }) => Promise<void>;
  onNew?: () => Promise<void>;
  /** Opens the project galaxy; shown beside "new session" in the sidebar. */
  onGalaxy?: () => void;
  /** Number of running console projects, drawn as a badge on the galaxy button. */
  galaxyRunning?: number;
  /** Opens the standalone automations surface below Project Launch. */
  onAutomations?: () => void;
  automationCount?: number;
  onOpenRemote: (host: string, workspace?: string, sessionPath?: string) => Promise<void>;
  onFocusPane: (id: string) => void;
  onClosePanes: (ids: string[]) => Promise<void>;
  onPause: (runtimeId: string) => void;
  onBranch?: (runtimeId: string, name: string) => Promise<void>;
  onArchive: (path: string, archived: boolean, runtimeId?: string) => Promise<void>;
  onRename: (path: string, title: string, mode?: "inline" | "dialog") => void;
  onCollapse: () => void;
  wallet: string;
  /** The focused session's approval mode, named on the tools entry. */
  approval?: ApprovalMode;
  onSettings: (section?: string) => void;
  onFiles: () => void;
  onView: (to: PaneView) => void;
  onReferenceSession?: (id: string, title: string) => void;
  onFeedback: (tab?: "send" | "mine") => void;
  // Reports with a new reply or a question waiting; the entry and the palette say so.
  feedbackUnread: number;
  onFind: () => void;
  onError: (e: unknown) => void;
}

/** The window's left column: what is mounted, what has been said in it, and who
 *  is signed in. It owns only what nothing outside it reads — which scope the
 *  session filter is on, whether the switcher is open, and which workspaces are
 *  folded. Everything else belongs to the window and arrives as a prop. */
export const Sidebar = memo(SidebarView);

function SidebarView({
  hub,
  collapsed,
  navShown,
  tree,
  treeRead,
  answered,
  runtimes,
  runs,
  active,
  activeWorkspace,
  liveIds,
  listedIds = liveIds,
  pinned,
  onPin,
  remotes,
  remoteTrees,
  reloadRemotes,
  reloadRemoteTrees,
  readRemoteTree,
  reloadTree,
  retryTree,
  paging,
  adder,
  opening,
  onOpen,
  onNew,
  onGalaxy,
  galaxyRunning,
  onAutomations,
  automationCount,
  onOpenRemote,
  onFocusPane,
  onClosePanes,
  onPause,
  onBranch,
  onArchive,
  onRename,
  onCollapse,
  wallet,
  approval,
  onSettings,
  onFiles,
  onView,
  onReferenceSession,
  onFeedback,
  feedbackUnread,
  onFind,
  onError,
}: Props) {
  const [railScope, setRailScope] = useState<SessionScope>("all");

  const [palette, setPalette] = useState(false);
  const [projectPicker, setProjectPicker] = useState(false);
  const [view, setView] = useState<SidebarView>("projects");
  // File-tree folds are keyed apart from project folds: switching tabs must
  // never collapse somebody's conversation list, or reopen a tree they shut.
  const [fileFolded, setFileFolded] = useState<Set<string>>(() => new Set());
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const [draftFiles, setDraftFiles] = useState<Record<string, string[]>>({});
  const [located, setLocated] = useState<{ target: string } | null>(null);
  const locatedOnce = useRef<typeof located>(null);
  const [folded, setFolded] = useSidebarFolds();

  const hiddenHosts = useHiddenHosts();
  // Hidden hosts stay manageable in settings but do not contribute project rows.
  const shownRemotes = useMemo(
    () => (remotes ?? []).filter((host) => !hiddenHosts.includes(host.name)),
    [remotes, hiddenHosts],
  );
  const online = (remotes ?? []).filter((h) => h.status === "connected" || h.status === "degraded").length;
  const newSessionRoot = activeWorkspace?.root;
  const startConversation = () => {
    if (onNew) return onNew();
    const runtime = runtimes.find((rt) => rt.id === active);
    return runtime?.host ? onOpenRemote(runtime.host, runtime.root) : onOpen({ root: newSessionRoot });
  };
  const paletteSettings = useMemo(() => {
    return SETTINGS.filter((x) => !x.hidden).map((x) => ({ id: `${x.section}:${x.anchor}`, label: t(x.title), path: t(SECTION_NAME[x.section] ?? x.section), keywords: (x.keywords ?? []).join(" ") }));
  }, []);
  const scopeCounts = useMemo(() => {
    const open = tree.flatMap((ws) => ws.sessions).filter((x) => !x.archived);
    const running = (x: { runtimeId?: string }) => !!x.runtimeId && runs[x.runtimeId]?.live;
    return {
      all: open.length,
      live: open.filter(running).length,
      waiting: open.filter((x) => !!x.runtimeId && runs[x.runtimeId]?.run === "halt").length,
      unread: open.filter((x) => x.unread).length,
      pinned: open.filter((x) => x.pinned).length,
    };
  }, [tree, runs]);
  const paletteTree = useMemo(() => [...tree, ...shownRemotes.flatMap((host) =>
    remoteWorkspaces(host, remoteTrees[host.name]).map((ws) => ({ ...ws, host: host.name })))], [tree, shownRemotes, remoteTrees]);
  const [over, setOver] = useState(false);
  const drop = useFileDrop((d) => {
    if (collapsed || adder.busy || d.text) return;
    if (d.paths.length !== 1) {
      onError(new Error(d.paths.length ? t("session.drop_one_folder_at_a") : t("session.the_local_path_is_unavailable")));
      return;
    }
    adder.addPath(d.paths[0]);
  }, (on, dt) => setOver(on && !!dt?.types.includes("Files")));

  // The shortcut the button prints. It was drawn and never bound, so the one
  // thing a person learns from the label did nothing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k" || e.altKey) return;
      e.preventDefault();
      setPalette((on) => !on);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // What the palette can do is what this column already offers, named once so
  // the two cannot drift into two different lists of the same thing.
  const commands = useMemo<Command[]>(
    () => [
      { id: "new", label: t("common.start_a_new_session"), icon: "plus", keywords: "new session chat 新建",
        run: () => void startConversation().catch(onError) },
      { id: "find", label: t("common.find_in_this_conversation"), icon: "search", keywords: "find search conversation 查找 搜索 对话",
        keys: chord("F"), run: onFind },
      { id: "view-flow", label: t("session.show_conversation"), icon: "menu", keywords: "conversation chat flow 对话 会话", keys: chord("1"), run: () => onView("flow") },
      { id: "view-analysis", label: t("session.show_run_analysis"), icon: "list", keywords: "run analysis trace 运行 分析", keys: chord("2"), run: () => onView("analysis") },
      { id: "view-browser", label: t("session.show_workbench"), icon: "panel", keywords: "workbench browser files 工作台 浏览器", keys: chord("3"), run: () => onView("browser") },
      { id: "files", label: t("common.files"), icon: "file", keywords: "files workspace explorer 文件 工作区", run: onFiles },
      { id: "storage", label: t("common.storage"), icon: "file", keywords: "storage disk data 存储 磁盘 数据",
        run: () => onSettings("storage") },
      { id: "ext", label: t("session.tools_and_integrations"), icon: "plug", keywords: "tools mcp skills 工具 集成",
        run: () => onSettings("extensions") },
      { id: "remote", label: t("session.where_it_runs"), icon: "server", keywords: "ssh local remote 运行环境",
        run: () => onSettings("remote") },
      { id: "providers", label: t("common.model_services"), icon: "layers", keywords: "model provider 模型 来源 服务",
        run: () => onSettings("providers") },
      { id: "usage", label: t("session.wallet_and_usage"), icon: "wallet", keywords: "usage cost token 用量 费用",
        run: () => onSettings("spend") },
      ...(FEEDBACK_RETIRED ? [] : [
        { id: "feedback", label: t("common.send_feedback"), icon: "feedback" as const, keywords: "feedback report bug idea suggestion 反馈 报告 问题 建议 意见",
          run: () => onFeedback("send") },
        { id: "feedback-mine", label: t("session.my_feedback"), icon: "feedback" as const, keywords: "feedback receipt status my reply 反馈 回执 进展 我的 回复",
          status: feedbackUnread > 0 ? t("common.n_to_review", { n: feedbackUnread }) : undefined, run: () => onFeedback("mine") },
      ]),
      { id: "community", label: t("common.community_and_contributors"), icon: "globe", keywords: "community contributors 社区 贡献者",
        run: () => onSettings("versions:community") },
      { id: "settings", label: t("common.settings"), icon: "settings", keywords: "settings preferences 设置 偏好",
        run: () => onSettings() },
    ],
    [newSessionRoot, onNew, onOpen, onOpenRemote, runtimes, active, onFiles, onView, onSettings, onFeedback, feedbackUnread, onFind, onError],
  );

  // Workspaces is memo'd: every prop below that crosses into it must keep its
  // identity while the workbench opens and closes. The window re-renders this
  // column whenever a pane's dock state changes, with tree/runtimes/folded all
  // untouched; an inline closure here would look "new" to memo and repaint the
  // whole project tree (the 780ms long task seen in the trace). Bind each of
  // them to the data it actually reads, so an unrelated re-render is a no-op.
  const onFold = useCallback((root: string, shut: boolean) => {
    const next = new Set(folded);
    if (shut) next.add(root);
    else next.delete(root);
    setFolded(next);
  }, [folded, setFolded]);
  const foldable = useMemo(() => [
    ...tree.filter((ws) => ws.sessions.length || ws.remaining).map((ws) => ws.root),
    ...shownRemotes.flatMap((host) => remoteWorkspaces(host, remoteTrees[host.name], runtimes)
      .filter((ws) => ws.sessions.length || ws.total || !remoteTrees[host.name] || runtimes.some((rt) => rt.host === host.name && workspaceContains(ws, rt.root)))
      .map((ws) => remoteProjectKey(host.name, ws.root))),
  ], [tree, shownRemotes, remoteTrees, runtimes]);
  const allFolded = foldable.length > 0 && foldable.every((key) => folded.has(key));
  const toggleAll = useCallback(() => setFolded(allFolded
    ? new Set([...folded].filter((key) => !foldable.includes(key))) : new Set([...folded, ...foldable])),
  [allFolded, folded, foldable, setFolded]);

  const fileRoots = useMemo(() => tree.map((ws) => ws.root), [tree]);
  const filesAllFolded = fileRoots.length > 0 && fileRoots.every((root) => fileFolded.has(root));
  const onFileFold = useCallback((root: string, shut: boolean) => setFileFolded((prev) => {
    const next = new Set(prev);
    if (shut) next.add(root); else next.delete(root);
    return next;
  }), []);
  const toggleAllFiles = useCallback(() => setFileFolded(filesAllFolded ? new Set() : new Set(fileRoots)), [filesAllFolded, fileRoots]);
  const changeView = useCallback((next: SidebarView) => {
    if (next === "files" && view !== "files") {
      // The focused project arrives already open one level; the rest wait.
      setFileFolded(new Set(tree
        .filter((ws) => !activeWorkspace || !workspaceContains(ws, activeWorkspace.root))
        .map((ws) => ws.root)));
    }
    setView(next);
  }, [view, tree, activeWorkspace]);
  const openFileFromRail = useCallback((path: string) => {
    onView("browser");
    sidebarFileTree.requestFile(path);
  }, [onView]);
  const createFile = useCallback(() => {
    const name = newFileName.trim().replace(/^\/+/, "");
    const root = activeWorkspace?.root ?? tree[0]?.root ?? "";
    if (!name || name.includes("..") || !root) return;
    const path = `${root.replace(/[\\/]+$/, "")}/${name}`;
    setDraftFiles((prev) => ({ ...prev, [root]: [...(prev[root] ?? []), name] }));
    setFileFolded((prev) => { const next = new Set(prev); next.delete(root); return next; });
    setNewFileName("");
    setNewFileOpen(false);
    openFileFromRail(path);
  }, [newFileName, activeWorkspace, tree, openFileFromRail]);

  const pickRecent = useCallback(async (host: string, workspace: TreeWorkspace, session: TreeSession) => {
    const held = sessionRuntime(session, runtimes, host);
    if (held) onFocusPane(held.id);
    else if (host) {
      await onOpenRemote(host, session.workspaceRoot || workspace.root, session.path);
      await readRemoteTree(host);
    } else await onOpen({ root: session.workspaceRoot || workspace.root, sessionPath: session.path });
    setRailScope("all");
    onFold(host ? remoteProjectKey(host, workspace.root) : workspace.root, false);
    setLocated({ target: host ? remoteProjectKey(host, workspace.root) + ":" + session.path : session.path });
    // Stay on the recent tab: opening one conversation must not yank the list
    // away, so several can be opened in a row without re-entering the tab.
  }, [runtimes, onFocusPane, onOpenRemote, readRemoteTree, onOpen, onError]);

  // Each node handed to Workspaces below is bound to its own inputs. An inline
  // value here would defeat memo on every unrelated window re-render.
  const recentPane = useMemo(() => view === "recent"
    ? <RecentSessionList hub={hub} hosts={shownRemotes} runs={runs} onPick={pickRecent} />
    : null, [view, hub, shownRemotes, runs, pickRecent]);
  const hasOtherRows = useCallback((needle: string, hideLegacy: boolean) =>
    shownRemotes.some((host) => remoteProjects(host, remoteTrees[host.name],
      runtimes, railScope, needle, listedIds, hideLegacy).length > 0),
  [shownRemotes, remoteTrees, runtimes, railScope, listedIds]);
  const retry = useMemo(() => retryTree ? () => void retryTree() : undefined, [retryTree]);
  const onPauseRow = useCallback((runtimeId: string) => onPause(runtimeId), [onPause]);
  const railAdder = useMemo(() => ({ ...adder, add: () => shownRemotes.length ? setProjectPicker(true) : adder.add() }),
    [adder, shownRemotes.length]);
  const filesAdder = useMemo(() => ({ ...railAdder, add: () => setNewFileOpen(true) }), [railAdder]);
  const remoteRows = useMemo(() => shownRemotes.some((host) => remoteWorkspaces(host, remoteTrees[host.name]).length > 0 || runtimes.some((rt) => rt.host === host.name)) ? (
    <RemoteHosts
      hub={hub}
      hosts={shownRemotes}
      runtimes={runtimes}
      active={active}
      onOpen={onOpenRemote}
      onFocus={onFocusPane}
      reload={reloadRemotes}
      trees={remoteTrees}
      reloadTrees={reloadRemoteTrees}
      readTree={readRemoteTree}
      onClose={onClosePanes}
      liveIds={liveIds}
      listedIds={listedIds}
      scope={railScope}
      previewLimit={5}
      folded={folded}
      onFold={onFold}
      onError={onError}
    />
  ) : null, [shownRemotes, remoteTrees, runtimes, hub, active, onOpenRemote, onFocusPane, reloadRemotes,
    reloadRemoteTrees, readRemoteTree, onClosePanes, liveIds, listedIds, railScope, folded, onFold, onError]);
  useEffect(() => {
    if (!located || view !== "projects" || locatedOnce.current === located) return;
    const row = [...document.querySelectorAll<HTMLElement>('.rail [role="treeitem"]')]
      .find((element) => element.dataset.target === located.target);
    if (!row) return;
    row.scrollIntoView?.({ block: "nearest" });
    row.focus({ preventScroll: true });
    locatedOnce.current = located;
  }, [located, view, tree, remoteTrees]);

  return (
    <>
    {projectPicker && <OpenProject hub={hub} adder={adder} hosts={shownRemotes}
      onClose={() => setProjectPicker(false)} onError={onError} onOpen={async (host, root) => {
        await onOpenRemote(host, root);
        await reloadRemoteTrees();
      }} />}
    {/* Outside the column's inert wrapper: a collapsed rail must still be
        reachable by the shortcut that opens this. */}
    <Palette
      open={palette}
      onClose={() => setPalette(false)}
      commands={commands}
      tree={paletteTree}
      settings={paletteSettings}
      onOpenSetting={(target) => onSettings(target)}
      runOf={(id) => (id ? runs[id]?.run : undefined)}
      onOpenSession={(path, ws) => void (ws.host ? onOpenRemote(ws.host, ws.root, path) : onOpen({ sessionPath: path })).catch(onError)}
    />
    {/* 收起而不是卸载：卸掉就丢了侧栏的滚动位置、Inspector 的展开、当前选
        中的面板。inert 是「看不见就够不着」那一半 —— 只做视觉隐藏的话，
        屏幕上没有的栏还能被 Tab 走进去。 */}
    <button className="railveil" data-action="chrome.rail" tabIndex={-1} aria-label={t("common.collapse_the_workspace_rail")} onClick={() => onCollapse()} />
    <div className="rail" inert={collapsed} ref={drop}>
      {over && !collapsed && !adder.busy && <div className="rail-drop" role="status"><StudioIcon name="folder" /><span>{t("session.drop_to_add_a_project")}</span></div>}
      <div className="railscroll">
      <div className="studio-rail-head">
        <div className="studio-brand" aria-label="Reasonix Studio">
          <span className="studio-brand-lockup" aria-hidden="true">
            <img className="studio-brand-logo" src={logoWordmark} alt="" draggable={false} />
            <small className="studio-brand-sub">studio</small>
          </span>
          <button type="button" className="studio-collapse" data-action="chrome.rail" title={t("session.collapse_sidebar")} aria-label={t("session.collapse_sidebar")} onClick={() => onCollapse()}>
            <StudioIcon name="panel" />
          </button>
        </div>
        <div className="studio-actions">
          <div className="studio-action-row">
            <button
              className="studio-new-task"
              data-action="session.new"
              title={`${t("common.start_a_new_session")}  (Alt N)`}
              aria-label={t("common.start_a_new_session")}
              onClick={() => void startConversation().catch(onError)}
            >
              <span aria-hidden="true"><StudioIcon name="plus" /></span><b className="studio-label">{t("common.start_a_new_session")}</b>
            </button>
            <button className="studio-search studio-search-icon" data-action="workspace.search"
              title={`${t("session.search_sessions_and_actions")}  (Ctrl K)`}
              aria-label={t("session.search_sessions_and_actions")} onClick={() => setPalette(true)}>
              <span aria-hidden="true"><StudioIcon name="search" /></span>
            </button>
          </div>
          <button
            className="studio-new-task studio-galaxy-entry"
            data-action="console.galaxy.open"
            title={t("app.project_launch")}
            aria-label={t("app.project_launch")}
            onClick={() => onGalaxy?.()}
          >
            <span aria-hidden="true"><StudioIcon name="galaxy" /></span>
            {(galaxyRunning ?? 0) > 0 && <i className="gal-badge" aria-hidden="true" title={t("common.n_running", { n: galaxyRunning ?? 0 })}>{(galaxyRunning ?? 0) > 9 ? "9+" : galaxyRunning}</i>}
            <b className="studio-label">{t("app.project_launch")}</b>
          </button>
          {onAutomations && (
            <button className="studio-new-task studio-automation-entry" data-action="automation.open"
              title={t("定时任务")} aria-label={t("定时任务")} onClick={onAutomations}>
              <span aria-hidden="true"><StudioIcon name="clock" /></span>
              {(automationCount ?? 0) > 0 && <i className="gal-badge" aria-hidden="true" title={t("自动化 · {n} 项", { n: automationCount ?? 0 })}>{automationCount}</i>}
              <b className="studio-label">{t("定时任务")}</b>
            </button>
          )}
        </div>
      </div>
      <RailFilterContext.Provider value={<SessionFilter scope={railScope} counts={scopeCounts} onScope={setRailScope} />}>
      <RailSearch resetKey={located}>
      <ContentMatches hub={hub} tree={tree} onOpen={onOpen} onError={onError} onReference={onReferenceSession} />
      <Workspaces
        hub={hub}
        tree={tree}
        treeRead={treeRead}
        answered={answered}
        runtimes={runtimes}
        active={active}
        folded={folded}
        onToggleAll={view === "files" ? toggleAllFiles : toggleAll}
        allFolded={view === "files" ? filesAllFolded : allFolded}
        view={view}
        onView={changeView}
        recentPane={recentPane}
        canFold={view === "files" ? fileRoots.length > 0 : foldable.length > 0}
        fileFolded={fileFolded}
        onFileFold={onFileFold}
        onOpenFile={openFileFromRail}
        currentRoot={activeWorkspace?.root}
        draftFiles={draftFiles}
        onFold={onFold}
        reload={reloadTree}
        retry={retry}
        paging={paging}
        previewLimit={5}
        hasOtherRows={hasOtherRows}
        opening={opening}
        onOpen={onOpen}
        onFocus={onFocusPane}
        onClose={onClosePanes}
        liveIds={liveIds}
        listedIds={listedIds}
        runs={runs}
        scope={railScope}
        pinned={pinned}
        onPin={onPin}
        onPause={onPauseRow}
        onBranch={onBranch}
        onArchive={onArchive}
        onRename={onRename}
        onError={onError}
        adder={view === "files" ? filesAdder : railAdder}
      >
        {remoteRows}
      </Workspaces>
      </RailSearch>
      </RailFilterContext.Provider>
      </div>
      {newFileOpen && (
        <AddWorkspaceDialog mode="file" busy={false} sources={[]} icon="file" color="default" name=""
          targetLabel={activeWorkspace?.name ?? tree[0]?.name ?? ""}
          nameDraft={newFileName} onName={setNewFileName} onSubmit={createFile}
          onClose={() => setNewFileOpen(false)}
          onPickFolder={() => {}} onAddSource={() => {}} onRemoveSource={() => {}}
          onIcon={() => {}} onColor={() => {}} />
      )}
      {!navShown && <div className="railfoot">
        <UpdateNotice onOpen={() => onSettings("versions")} />
        <SidebarTools wallet={wallet} approval={approval} online={online} onSettings={onSettings} onFiles={onFiles} />
        {!FEEDBACK_RETIRED && (
          <button className="studio-feedback" data-action="feedback.open" onClick={() => onFeedback(feedbackEntryTab(feedbackUnread))}>
            <span aria-hidden="true"><StudioIcon name="feedback" /></span>
            <b>{t("common.send_feedback")}</b>
            <FeedbackBadge unread={feedbackUnread} />
          </button>
        )}
      </div>}
    </div>
    </>
  );
}
