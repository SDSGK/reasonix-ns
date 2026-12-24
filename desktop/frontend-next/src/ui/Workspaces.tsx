import { inScope, sessionRuntime, type SessionScope } from "./sessionScope";
import { Fragment, type ReactNode, memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { hidesLegacySessions, onHidesLegacySessionsChange } from "../state/prefs";
import { onSessionQuickActionsChange, showsSessionQuickActions } from "../state/sessionQuick";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import type { HubPort, RuntimeView, TreeSession, TreeWorkspace } from "../port/hub";
import { workspaceContains } from "../port/hub";
import { HttpError } from "../port/http_error";
import type { Adder } from "./addws";
import { pinToViewport } from "./place";
import { useRailQuery } from "./railsearch";
import { StudioIcon } from "./StudioIcon";
import { TreeEmpty, TreeReading } from "./TreeReading";
import { ListingProgress } from "./ListingProgress";
import { SessionPagingMore } from "./SessionPagingMore";
import { copyText } from "./CopyButton";
import { sessionInfoText } from "./sessionInfo";
import { saveSessionFile } from "./sessionExport";
import { useTreeKeys } from "./tree";
import { useDismiss } from "./dismiss";
import { asksDelete } from "./keys";
import { clearDraftForSession } from "./drafts";
import { WorkspaceOrder, workspaceMenuKeys } from "./WorkspaceOrder";
import { WorkspaceReveal } from "./WorkspaceReveal";
import { SessionMenu } from "./SessionMenu";
import { useSessionMove } from "./useSessionMove";
import { useSessionMoveTo } from "./useSessionMoveTo";
import { pinnedFirst } from "./pinorder"; import { Hit } from "./Hit"; import { WsMark } from "./WsMark"; import { ProjectMenuExtras } from "./ProjectMenuExtras"; import { ProjectWikiAction } from "./ProjectWikiAction";
import { Confirm, removeHint, sessionDeleteHint } from "./WorkspaceConfirm";
import { LeadDot, UnreadCount } from "./UnreadMark";
import { useSessionOutcome } from "./useSessionOutcome";
import { PeerThreadMark } from "./peerthreads";
import { NO_PAGING, atCap, answers, unloaded, type TreePaging, type TreeView } from "./treewindow";
import { SessionBatch, useSelectedRows } from "./SessionBatch";
import { ProjectsHeader, type SidebarView } from "./ProjectsHeader";
import { SidebarFilesView } from "./sidebar_filetree";
import { useWorkspaceDrag } from "./useWorkspaceDrag";
import { SessionTail } from "./SessionAge";
import { SessionArchiveAction, SessionMoreAction, SessionPinAction } from "./SessionRowActions";
import { useSessionMutation, type SessionMutation } from "./useSessionMutation";
import { projectColorCss, useProjectIcons } from "./projectIcon";
import { useProjectAliases } from "./projectAlias";
import { ProjectIconPanel } from "./workspaces_projecticon";
import { ProjectAliasPanel } from "./workspaces_projectalias";
import { useEditProject } from "./useEditProject";

const parentOf = (root: string) => root.replace(/[/\\]+$/, "").split(/[/\\]/).slice(-2, -1)[0] ?? "";

interface Props {
  hub: HubPort;
  tree: TreeWorkspace[];
  treeRead: boolean; // false until the kernel first answers; an empty tree before then is unread.
  answered?: TreeView | null;
  runtimes: RuntimeView[];
  active: string;
  folded: Set<string>; // the window's own state, not the kernel's; kept here across reloads.
  onFold: (root: string, folded: boolean) => void;
  reload: () => Promise<void>;
  retry?: () => void;
  paging?: TreePaging;
  previewLimit?: number;
  onToggleAll?: () => void;
  view?: SidebarView; // which top tab is showing.
  onView?: (view: SidebarView) => void;
  recentPane?: ReactNode; // mounted only while the recent tab is active.
  allFolded?: boolean;
  canFold?: boolean;
  fileFolded?: Set<string>; // kept apart from project folds so switching tabs does not collapse either.
  onFileFold?: (root: string, folded: boolean) => void;
  onOpenFile?: (path: string) => void;
  currentRoot?: string; // the focused session's project opens its first file level.
  draftFiles?: Record<string, string[]>; // files tab names shown until a kernel can write them.
  opening?: string; // session path being opened; selected and busy until the kernel answers.
  onOpen: (req: { root?: string; sessionPath?: string }) => Promise<void>;
  onFocus: (id: string) => void;
  onClose: (ids: string[]) => Promise<void>;
  liveIds: (ids: string[]) => string[]; // a callback: run state changes constantly.
  listedIds?: (ids: string[]) => string[];
  runs: Record<string, { run: string; live: boolean }>;
  scope?: SessionScope;
  pinned?: Set<string>;
  onPin?: (path: string) => void;
  onPause?: (runtimeId: string) => void;
  onBranch?: (runtimeId: string, name: string) => Promise<void>;
  onArchive?: (path: string, archived: boolean, runtimeId?: string) => Promise<void>;
  onRename: (path: string, title: string, mode?: "inline" | "dialog") => void;
  onError: (e: unknown) => void;
  // 打开项目这个动作归 App —— 首启那条横幅按的是同一个它。
  adder: Adder;
  // Remote projects share the same tree and keyboard navigation as local ones.
  children?: ReactNode;
  hasOtherRows?: (needle: string, hideLegacy: boolean) => boolean;
}

// A pre-first-turn session has only a file name; call it "new" not a timestamp.
const rowLabel = (session: TreeSession) =>
  session.title || (session.runtimeId && !session.turns ? t("common.new_session") : session.name);

function WorkspacesView({ hub, tree, treeRead, answered = null, runtimes, active, folded, reload, retry, paging = NO_PAGING, previewLimit = Infinity, onFold, onToggleAll, view = "projects", onView, recentPane, allFolded, canFold, fileFolded = new Set(), onFileFold = () => {}, onOpenFile = () => {}, currentRoot = "", draftFiles = {}, opening = "", onOpen, onFocus, onClose, liveIds, listedIds = liveIds, runs, scope = "all", pinned = new Set(), onPin = () => {}, onPause = () => {}, onBranch, onArchive = async () => {}, onRename, onError, adder, children, hasOtherRows }: Props) {
  const [busy, setBusy] = useState("");
  const outcome = useSessionOutcome(hub);
  const [confirm, setConfirm] = useState("");
  // A project whose folder went missing: ask about it, not a manual removal.
  const [gone, setGone] = useState("");
  const failIn = (ws: TreeWorkspace, e: unknown) => {
    if (e instanceof HttpError && e.reason?.code === "workspace.folder_missing") { setGone(ws.root); setConfirm(ws.root); } else onError(e);
  };
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const selectFrom = useRef("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // The row a Delete key asked about; focus returns here when the question closes.
  const askedByKey = useRef("");
  const needle = useRailQuery();
  // Every project's own mark, read from this machine's store.
  const marks = useProjectIcons();
  // Display aliases, keyed by the same root; an alias is never the disk name.
  const aliases = useProjectAliases();
  const editProject = useEditProject(hub, reload, onError);
  const label = (ws: TreeWorkspace) => aliases[ws.root] || ws.name;
  // A root's own runtime lists it; otherwise any local runtime's port reads
  // granted folders via ?root=. The machine port only serves settings routes,
  // so using it for files answers 404.
  const portOf = useCallback((root: string) => {
    const held = runtimes.find((rt) => !rt.host && rt.root === root)
      ?? runtimes.find((rt) => !rt.host);
    return held ? hub.portFor(held) : hub.machinePort();
  }, [hub, runtimes]);
  useEffect(() => { setSelection((current) => current === null ? null : new Set()); }, [needle, scope]);
  const toggleSelection = (path: string) => setSelection((current) => {
    if (!current) return current;
    const next = new Set(current);
    if (next.has(path)) next.delete(path); else next.add(path);
    return next;
  });
  const treeKeys = useTreeKeys();
  const mutations = useSessionMutation(onError);
  const [editing, setEditing] = useState("");
  const hideLegacy = useSyncExternalStore(onHidesLegacySessionsChange, hidesLegacySessions, hidesLegacySessions);
  const quickActions = useSyncExternalStore(onSessionQuickActionsChange, showsSessionQuickActions, showsSessionQuickActions);
  const [sessionMenu, setSessionMenu] = useState("");
  // The icon/colour panel opens inside the menu, so it needs no position of its own.
  const [iconPanel, setIconPanel] = useState(false);
  const order = useSessionMove(hub, reload, onError, !!needle);
  const moveTo = useSessionMoveTo(hub, tree, reload, rowLabel, () => adder.add());
  const [sessionMenuAt, setSessionMenuAt] = useState({ x: 0, y: 0 });
  const sessionMenuBox = useRef<HTMLDivElement>(null);
  const sessionMenuPortal = useRef<HTMLDivElement>(null);
  const menuTrigger = useRef<HTMLElement | null>(null);
  const dismissMenu = () => {
    if (menuTrigger.current?.dataset.target === sessionMenu) menuTrigger.current.focus();
    setSessionMenu("");
    setIconPanel(false);
  };
  const openRowMenu = (root: string, trigger: HTMLElement, at?: { x: number; y: number }) => {
    menuTrigger.current = trigger;
    // Each project's menu opens with its own panel shut.
    setIconPanel(false);
    const anchor = trigger.getBoundingClientRect();
    setSessionMenuAt(at ?? { x: anchor.right + 8, y: anchor.top - 7 });
    setSessionMenu(root);
  };
  useDismiss(!!sessionMenu, sessionMenuBox, dismissMenu, sessionMenuPortal);
  useEffect(() => {
    if (sessionMenu && menuTrigger.current?.dataset.target === sessionMenu) {
      sessionMenuPortal.current?.querySelector<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)')?.focus();
    }
  }, [sessionMenu]);
  useLayoutEffect(() => {
    if (sessionMenuPortal.current) pinToViewport(sessionMenuPortal.current, sessionMenuAt.x, sessionMenuAt.y, 12);
  }, [sessionMenu, sessionMenuAt]);
  // Finishing is a transition this run witnessed, not a state a row can hold.
  const priorRun = useRef<Record<string, string>>({});
  const [justDone, setJustDone] = useState<Set<string>>(new Set());

  // Done-at-mount is history; each timer clears only its own ids.
  useEffect(() => {
    const fresh = newlyDone(priorRun.current, runs);
    if (fresh.length === 0) return;
    setJustDone((prev) => new Set([...prev, ...fresh]));
    window.setTimeout(() => {
      setJustDone((prev) => {
        const next = new Set(prev);
        for (const id of fresh) next.delete(id);
        return next;
      });
    }, 1200);
  }, [runs]);
  // Folders whose next page is being read, or could not be.
  const [paged, setPaged] = useState<Record<string, "loading" | "failed">>({});
  const more = async (root: string) => {
    setPaged((prev) => ({ ...prev, [root]: "loading" }));
    try {
      await paging.more(root);
      setPaged(({ [root]: _, ...rest }) => rest);
    } catch {
      setPaged((prev) => ({ ...prev, [root]: "failed" }));
    }
  };
  const [spread, setSpread] = useState<Set<string>>(new Set());
  // Only a name shared by two folders earns the extra disambiguating word.
  const twice = new Set(tree.map((w) => w.name).filter((n, i, all) => all.indexOf(n) !== i));

  // An open row focuses its pane; a second runtime for one transcript is refused.
  const pick = async (ws: TreeWorkspace, session: TreeSession) => {
    // The two reads can disagree during a close; focusing a stale id does nothing.
    const held = sessionRuntime(session, runtimes);
    // Looking clears the dot; the kernel is told so other windows clear it too.
    outcome.markSeen(session);
    if (held) {
      onFocus(held.id);
      return;
    }
    try {
      await onOpen({ root: session.workspaceRoot || ws.root, sessionPath: session.path });
    } catch (e) {
      failIn(ws, e);
    }
  };

  const startSession = async (ws: TreeWorkspace) => {
    setBusy("new:" + ws.root);
    try {
      await onOpen({ root: ws.root });
    } catch (e) {
      failIn(ws, e);
    } finally {
      setBusy("");
    }
  };

  // Dragging reorders the whole remembered list, so a search that hides rows turns it off.
  const drag = useWorkspaceDrag(needle ? [] : tree.filter((w) => w.remembered).map((w) => w.root), async (root, before) => {
    try {
      await hub.placeWorkspace(root, before);
      await reload();
    } catch (e) {
      onError(e);
    }
  });

  const panesOf = (root: string) => {
    const workspace = tree.find((ws) => ws.root === root);
    return runtimes.filter((rt) => !rt.host && (workspace ? workspaceContains(workspace, rt.root) : rt.root === root)).map((rt) => rt.id);
  };

  const dropWorkspace = async (ws: TreeWorkspace) => {
    if (confirm !== ws.root) {
      setGone("");
      setConfirm(ws.root);
      return;
    }
    setConfirm("");
    setGone("");
    try {
      // Close panes first: the kernel will not pull a folder out from under a
      // writer, and the reader cannot tell which of eight tabs belong here.
      const open = panesOf(ws.root);
      if (open.length && liveIds(open).length === 0) await onClose(open);
      await hub.removeWorkspace(ws.root);
      await reload();
    } catch (e) {
      onError(e);
    }
  };

  useEffect(() => {
    const path = askedByKey.current;
    if (!path || confirm === path) return;
    askedByKey.current = "";
    // Another question took over: its own button holds focus now.
    if (confirm) return;
    const rows = treeKeys.ref.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [];
    for (const el of rows) if (el.dataset.target === path) el.focus();
  }, [confirm, treeKeys.ref]);

  const askDelete = (path: string) => {
    askedByKey.current = path;
    setConfirm(path);
  };

  // Last keyboard row; a fold that hides it hands focus back to the folder row.
  const focused = useRef<HTMLElement | null>(null);

  // A branch closing under the focus would leave the keyboard in folded-away rows.
  const shutBefore = useRef(new Set<string>());
  useLayoutEffect(() => {
    const panels = [...(treeKeys.ref.current?.querySelectorAll<HTMLElement>("[data-kids]") ?? [])];
    const shut = new Set(panels.filter((el) => !el.hasAttribute("data-open")).map((el) => el.dataset.kids ?? ""));
    const closed = [...shut].filter((key) => key !== "" && !shutBefore.current.has(key));
    shutBefore.current = shut;
    const active = document.activeElement;
    const held = active && active !== document.body ? active : focused.current;
    if (!closed.length || !held) return;
    for (const key of closed) {
      if (!panels.find((el) => el.dataset.kids === key)?.contains(held)) continue;
      treeKeys.ref.current?.querySelector<HTMLElement>(`[data-target="${CSS.escape(key)}"]`)?.focus();
      break;
    }
  }, [folded, spread, needle, tree, treeKeys.ref]);

  const mutate = (session: TreeSession, kind: SessionMutation) => {
    if (sessionMenu) dismissMenu();
    const row = [...(treeKeys.ref.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])].find((el) => el.dataset.target === session.path) ?? null;
    void mutations.run(session.path, kind, row, () => kind === "read" ? hub.markSessionRead(session.path).then(reload) : kind === "pin" ? onPin(session.path) : onArchive(session.path, !session.archived, session.runtimeId));
  };
  const archive = (session: TreeSession) => mutate(session, "archive");

  const dropSession = async (session: TreeSession, withCopies = false) => {
    if (confirm !== session.path) {
      setConfirm(session.path);
      return;
    }
    // The row and its focus go together; the next row (or the last) takes over.
    const rows = [...(treeKeys.ref.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
    const asked = treeKeys.ref.current?.querySelector('[role="alertdialog"]');
    const after = asked ? rows.findIndex((el) => asked.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) : -1;
    const heir = after >= 0 ? rows[after] : rows[rows.length - 1];
    setConfirm("");
    try {
      // Close an idle pane first; a running one is left for the kernel to refuse.
      if (session.runtimeId && liveIds([session.runtimeId]).length === 0) await onClose([session.runtimeId]);
      // Take copies first so a refused one leaves the conversation in place.
      if (withCopies) for (const copy of session.copies ?? []) await hub.removeSession(copy.path);
      await hub.removeSession(session.path);
      clearDraftForSession("", session.path);
      await reload();
      if (document.activeElement && document.activeElement !== document.body) return;
      (heir?.isConnected ? heir : treeKeys.ref.current?.querySelector<HTMLElement>('[role="treeitem"]'))?.focus();
    } catch (e) {
      onError(e);
    }
  };

  const autoName = async (session: TreeSession) => {
    setBusy("name:" + session.path);
    try {
      const { title } = await hub.autoNameSession(session.path);
      await hub.renameSession(session.path, title);
      await reload();
    } catch (e) {
      onError(e);
    } finally {
      setBusy("");
      setSessionMenu("");
    }
  };

  const saveSession = async (session: TreeSession, format: "json" | "md" = "json") => {
    setBusy("export:" + session.path);
    try {
      await saveSessionFile(hub, session, format);
    } catch (e) {
      onError(e);
    } finally {
      setBusy("");
      setSessionMenu("");
    }
  };

  const hit = (ws: TreeWorkspace) => {
    if (!needle) return ws;
    const named = (x: TreeSession) => (x.title || x.name || "").toLowerCase().includes(needle);
    if (ws.name.toLowerCase().includes(needle)) return ws;
    const sessions = ws.sessions.filter(named);
    return sessions.length || ws.countsComplete === false ? { ...ws, sessions } : null;
  };
  const searchedTree = needle ? (tree.map(hit).filter(Boolean) as TreeWorkspace[]) : tree;
  const shownTree = searchedTree
    .map((ws) => ({
      ...ws,
      sessions: pinnedFirst(ws.sessions.filter((session) =>
        inScope(session, scope, !!needle, !!session.runtimeId && listedIds([session.runtimeId]).length > 0, pinned.has(session.path), hideLegacy, !!session.runtimeId && runs[session.runtimeId]?.run === "halt")), pinned),
    }))
    .filter((ws) => scope === "all" || ws.sessions.length > 0 || ws.countsComplete === false);
  // Folds rest while a search is on, so they cannot hide matched rows.
  const searching = !!needle;
  const loadedRows = (root: string) => tree.find((x) => x.root === root)?.sessions.length ?? 0;
  // Count archived in that view, active otherwise, all during a search.
  const kernelScope = scope === "archived" ? "archived" : searching ? "" : "active";
  const [asked, setAsked] = useState(needle);
  useEffect(() => {
    if (!needle) return setAsked("");
    const wait = setTimeout(() => setAsked(needle), 250);
    return () => clearTimeout(wait);
  }, [needle]);
  useEffect(() => {
    paging.view({ scope: kernelScope, q: asked });
  }, [paging, kernelScope, asked]);
  const pagedScope = scope === "all" || scope === "archived";
  const visibleSessions = (ws: TreeWorkspace) => needle || scope !== "all" || selection || expanded.has(ws.root)
    ? ws.sessions : ws.sessions.filter((session, index) => index < previewLimit || session.runtimeId === active || session.path === opening);
  const displayed = shownTree.filter((ws) => needle || !folded.has(ws.root))
    .flatMap(visibleSessions);
  const selected = useSelectedRows(displayed, selection, setSelection);
  const otherRows = hasOtherRows ? hasOtherRows(needle, hideLegacy) : !!children;

  return (
    <>
      {moveTo.dialog}
      <SessionBatch hub={hub} selection={selection} selected={selected} displayed={displayed} onSelect={setSelection}
        onExit={() => document.querySelector<HTMLElement>(`[data-action="workspace.menu"][data-target="${CSS.escape(selectFrom.current)}"]`)?.focus()}
        onBusy={(pending) => { setBusy(pending ? "batch" : ""); if (pending) { setSessionMenu(""); setEditing(""); setConfirm(""); } }}
        onClose={onClose} onArchive={onArchive} liveIds={liveIds} reload={reload} onError={onError} />
      <ProjectsHeader adder={adder} view={view} onView={onView} onToggleAll={onToggleAll} allFolded={needle ? false : allFolded} canFold={canFold} searching={!!needle} />
      {view === "recent" ? (
        <div className="scroll">{recentPane}</div>
      ) : view === "files" ? (
        <SidebarFilesView shownTree={shownTree} label={label} portOf={portOf}
          fileFolded={fileFolded} onFileFold={onFileFold} currentRoot={currentRoot}
          onOpenFile={onOpenFile} draftFiles={draftFiles} treeKeys={treeKeys} focused={focused} />
      ) : (
      <div className="scroll">
        <div role="tree" aria-label={t("session.projects_and_conversations")} aria-multiselectable={selection !== null} inert={busy === "batch"} data-action-keydown="tree.navigate" ref={treeKeys.ref} onKeyDown={treeKeys.onKeyDown}
          onFocus={(ev) => { focused.current = ev.target as HTMLElement; }}>
          {shownTree.map((ws) => {
            const hasChildren = ws.sessions.length > 0 || ws.countsComplete === false || ws.listingState === "degraded" || (pagedScope && unloaded(ws, loadedRows(ws.root)) > 0);
            const visible = visibleSessions(ws);
            const hidden = ws.sessions.length - visible.length;
            const shut = hasChildren && !needle && folded.has(ws.root);
            const mark = marks[ws.root];
            const doomed = confirm === ws.root ? panesOf(ws.root) : []; // only while the question is on screen
            const busyPanes = liveIds(doomed).length;
            return (
              <div className="wsnode" key={ws.root} data-current={panesOf(ws.root).includes(active) ? "" : undefined} data-missing={ws.missing ? "" : undefined}>
                {confirm === ws.root ? (
                  <Confirm
                    what={gone === ws.root ? t("session.folder_gone_remove_from_list", { name: label(ws) }) : t("session.remove_name_from_the_list", { name: label(ws) })}
                    hint={removeHint(doomed.length, busyPanes)}
                    go={t("common.remove")}
                    danger={busyPanes > 0}
                    onGo={() => void dropWorkspace(ws)}
                    onCancel={() => { setConfirm(""); setGone(""); }}
                  />
                ) : (
                  <div
                    ref={sessionMenu === ws.root ? sessionMenuBox : undefined}
                    data-action-contextmenu="workspace.menu"
                    data-action-keydown="workspace.menu"
                    data-action-dragstart="workspace.reorder"
                    data-action-dragover="workspace.reorder"
                    data-action-dragleave="workspace.reorder"
                    data-action-drop="workspace.reorder"
                    data-action-dragend="workspace.reorder"
                    data-target={ws.root}
                    data-drop={drag.over?.root === ws.root ? drag.over.edge : undefined}
                    data-dragging={drag.dragging === ws.root ? "" : undefined}
                    draggable={ws.remembered && !needle}
                    onDragStart={(ev) => drag.start(ev, ws.root)}
                    onDragOver={(ev) => drag.hover(ev, ws.root)}
                    onDragLeave={() => drag.leave(ws.root)}
                    onDrop={(ev) => drag.drop(ev, ws.root)}
                    onDragEnd={drag.end}
                    className="wsrow ds-proj"
                    role="treeitem"
                    aria-level={1}
                    aria-haspopup="menu"
                    aria-expanded={hasChildren ? !shut : undefined}
                    onClick={() => { if (hasChildren) onFold(ws.root, !shut); }}
                    onContextMenu={(ev) => {
                      if ((ev.target as HTMLElement).closest("input, textarea, [role='menu']")) return;
                      ev.preventDefault();
                      ev.stopPropagation();
                      openRowMenu(ws.root, ev.currentTarget, ev.clientX || ev.clientY ? { x: ev.clientX, y: ev.clientY } : undefined);
                    }}
                    onKeyDown={(ev) => {
                      if (ev.target !== ev.currentTarget) return;
                      if (ev.key !== "ContextMenu" && !(ev.shiftKey && ev.key === "F10")) return;
                      ev.preventDefault();
                      ev.stopPropagation();
                      openRowMenu(ws.root, ev.currentTarget);
                    }}
                  >
                    <WsMark open={hasChildren ? !shut : undefined} icon={mark?.icon} color={projectColorCss(mark?.color)} />
                    <span className="wsname ds-title" title={`${label(ws)} — ${ws.root}`}>
                      {label(ws)}
                    </span>
                    {/* A tag is this project's identity, so it takes a second line and the name keeps the row. */}
                    {(ws.isolated || twice.has(ws.name)) && (
                      <span className="wsmeta">
                        <em className="wstag">{ws.isolated ? t("common.isolated") : parentOf(ws.root)}</em>
                      </span>
                    )}
                    <span className="wsacts">
                      {shut && <UnreadCount n={ws.sessions.filter((x) => x.unread).length} />}
                      <span className="rowswap">
                      <span className="rowbtns">
                      <button
                        data-action="session.new"
                        className="wsadd"
                        data-busy={busy === "new:" + ws.root ? "" : undefined}
                        disabled={ws.missing}
                        title={t("common.start_a_new_session_in", { name: label(ws) })}
                        aria-label={t("common.start_a_new_session_in", { name: label(ws) })}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          void startSession(ws);
                        }}
                      >
                        <StudioIcon name="plus" />
                      </button>
                      <button
                        className="wsmore"
                        data-action="workspace.menu"
                        data-target={ws.root}
                        title={t("common.more_actions")}
                        aria-label={t("common.project_actions_name", { name: label(ws) })}
                        aria-expanded={sessionMenu === ws.root}
                        aria-haspopup="menu"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          if (sessionMenu === ws.root) setSessionMenu("");
                          else openRowMenu(ws.root, ev.currentTarget);
                        }}
                      >
                        <StudioIcon name="more" />
                      </button>
                      </span>
                      </span>
                    </span>
                    {sessionMenu === ws.root && createPortal(
                      <div ref={sessionMenuPortal} className="session-pop" role="menu" aria-label={t("common.project_actions")} data-action-keydown="workspace.menu" data-target={ws.root} onKeyDown={workspaceMenuKeys} onClick={(ev) => ev.stopPropagation()}>
                        <div className="session-pop-head">
                          <b>{label(ws)}</b>
                          <small className="session-pop-path" title={ws.root}>{ws.root}</small>
                        </div>
                        <WorkspaceReveal ws={ws} hub={hub} dismiss={dismissMenu} onError={onError} />
                        {ws.remembered && <WorkspaceOrder root={ws.root} position={tree.filter((w) => w.remembered).findIndex((w) => w.root === ws.root)} total={tree.filter((w) => w.remembered).length}
                          hub={hub} reload={reload} dismiss={dismissMenu} onError={onError} />}
                        <ProjectMenuExtras canSelect={displayed.length > 0} selecting={selection !== null} onSelect={() => { selectFrom.current = ws.root; setSelection(new Set()); }} dismiss={dismissMenu} />
                        <ProjectWikiAction ws={ws} hub={hub} dismiss={dismissMenu} onError={onError} />
                        <div className="session-pop-group">
                          <button role="menuitem" data-action="workspace.edit-info" data-target={ws.root}
                            onClick={() => { dismissMenu(); void editProject.openFor(ws, aliases[ws.root], marks[ws.root]); }}>
                            <StudioIcon name="edit" /><span>{t("session.edit_project_info")}</span>
                          </button>
                        </div>
                        {ws.remembered && <ProjectAliasPanel root={ws.root} folderName={ws.name} alias={aliases[ws.root]} />}
                        <ProjectIconPanel root={ws.root} mark={mark} iconPanel={iconPanel} setIconPanel={setIconPanel} />
                        <div className="session-pop-group">
                          <button className="danger" role="menuitem" data-action="workspace.remove" onClick={() => { setConfirm(ws.root); dismissMenu(); }}>
                            <StudioIcon name="close" /><span>{t("common.remove_from_the_list")}</span><small>{t("common.keeps_files")}</small>
                          </button>
                        </div>
                      </div>,
                      document.body,
                    )}
                  </div>
                )}

                {/* 子项自己成一块，才能拿到那条层级引导线。缩进单独说不清楚层级：
                    两级差 18px，扫一眼只读得出“有点错位”。 */}
                {hasChildren && (
                  <div className="ws-children" data-open={shut ? undefined : ""} data-kids={ws.root} inert={shut}>
                  <div className="kids">
                {visible.map((session) => {
                    const on = opening ? session.path === opening : session.runtimeId === active;
                    const run = session.runtimeId ? runs[session.runtimeId]?.run : undefined;
                    const dot = outcome.dot(session, run);
                    if (confirm === session.path && !shut) {
                      return (
                        <Confirm
                          key={session.path}
                          what={t("common.delete_name", { name: rowLabel(session) })}
                          hint={sessionDeleteHint(session.copies?.length ?? 0, !!session.runtimeId, !!session.runtimeId && liveIds([session.runtimeId]).length > 0)}
                          go={t("common.delete")}
                          danger
                          alt={(session.copies?.length ?? 0) > 0 ? { label: t("session.delete_with_n_copies", { n: session.copies!.length }), onGo: () => void dropSession(session, true) } : undefined}
                          onGo={() => void dropSession(session)}
                          onCancel={() => setConfirm("")}
                        />
                      );
                    }
                    const versions = session.versions ?? [];
                    const copies = session.copies ?? [];
                    const kept = [...versions.map((s) => ({ s, version: true })), ...copies.map((s) => ({ s, version: false }))];
                    const open = spread.has(session.path);
                    return (
                      <Fragment key={session.path}>
                      <div
                        ref={sessionMenu === session.path ? sessionMenuBox : undefined}
                        data-action-click={selection ? "session.selection" : "session.open"}
                        data-action-contextmenu="session.menu"
                        aria-haspopup="menu"
                        data-action-keydown={selection ? ["session.selection"] : ["session.open", "session.delete", "session.menu", "session.move"]}
                        data-target={session.path}
                        className="sessrow sessrow-context ds-row"
                        role={shut ? "none" : "treeitem"}
                        aria-level={2}
                        aria-label={rowLabel(session)}
                        aria-selected={selection ? selection.has(session.path) : on}
                        data-on={on ? "" : undefined}
                        data-live={session.runtimeId ? "" : undefined}
                        data-run={run === "idle" ? undefined : run}
                        data-unread={session.unread ? "" : undefined}
                        data-outcome={dot}
                        data-just-done={session.runtimeId && justDone.has(session.runtimeId) ? "" : undefined}
                        data-busy={opening === session.path || mutations.pending.has(session.path) ? "" : undefined}
                        onClick={(ev) => { if (selection) toggleSelection(session.path); else if (ev.detail < 2 && mutations.pending.get(session.path) !== "archive") void pick(ws, session); }}
                        data-action-dblclick={selection ? undefined : "session.rename"}
                        onDoubleClick={(ev) => {
                          if (selection || mutations.pending.has(session.path) || (ev.target as HTMLElement).closest("input, button, [role='menu']")) return;
                          setEditing(session.path);
                        }}
                        onContextMenu={(ev) => {
                          if ((ev.target as HTMLElement).closest("input, textarea, [role='menu']")) return;
                          if (selection || mutations.pending.has(session.path)) { ev.preventDefault(); return; }
                          ev.preventDefault();
                          ev.stopPropagation();
                          openRowMenu(session.path, ev.currentTarget, { x: ev.clientX, y: ev.clientY });
                        }}
                        tabIndex={0}
                        onKeyDown={(ev) => {
                          if (ev.target !== ev.currentTarget) return;
                          if (mutations.pending.has(session.path)) return;
                          if (editing === session.path) return;
                          if (selection) {
                            if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ev.stopPropagation(); toggleSelection(session.path); }
                            return;
                          }
                          if (ev.key === "ContextMenu" || ev.shiftKey && ev.key === "F10") {
                            ev.preventDefault(); ev.stopPropagation(); openRowMenu(session.path, ev.currentTarget);
                          } else if (ev.altKey && (ev.key === "ArrowUp" || ev.key === "ArrowDown")) {
                            ev.preventDefault(); ev.stopPropagation();
                            const direction = ev.key === "ArrowUp" ? -1 : 1;
                            if (direction === -1 ? order.canMove(ws, session).up : order.canMove(ws, session).down) void order.move(session, direction);
                          } else if (ev.key === "Enter" || ev.key === " ") {
                            ev.preventDefault();
                            ev.stopPropagation();
                            void pick(ws, session);
                          } else if (asksDelete(ev)) {
                            ev.preventDefault();
                            askDelete(session.path);
                          }
                        }}
                      >
                        {selection && <input type="checkbox" className="session-select" tabIndex={-1} aria-label={t("session.select_session_name", { name: rowLabel(session) })}
                          data-action-click="session.selection" data-action-change="session.selection" data-target={session.path} checked={selection.has(session.path)}
                          onClick={(ev) => ev.stopPropagation()} onChange={() => toggleSelection(session.path)} />}
                        <LeadDot tone={dot} />
                        {editing === session.path ? (
                          <input className="sessedit" aria-label={t("common.rename_this_session")} placeholder={t("common.chat_title")} autoFocus
                            defaultValue={session.title || session.name}
                            onClick={(ev) => ev.stopPropagation()}
                            data-action-blur="session.rename" data-action-keydown="session.rename" data-target={session.path}
                            onBlur={(ev) => {
                              const next = ev.currentTarget.value.trim();
                              setEditing("");
                              if (next !== "" && next !== (session.title || session.name).trim()) onRename(session.path, next, "inline");
                            }}
                            onKeyDown={(ev) => {
                              if (ev.key === "Enter") {
                                ev.preventDefault();
                                ev.currentTarget.blur();
                              } else if (ev.key === "Escape") {
                                ev.preventDefault();
                                ev.stopPropagation();
                                ev.currentTarget.value = session.title || session.name;
                                ev.currentTarget.blur();
                              }
                            }} />
                        ) : (
                          <span className="sesstitle ds-title" title={rowLabel(session)}>
                            <span><Hit text={rowLabel(session)} needle={needle} /></span>{session.isolated && <em className="sessarch" title={session.workspaceRoot}>{t("common.isolated")}</em>}{session.archived && <em className="sessarch">{t("common.archived")}</em>}
                            {session.metadataState === "pending" && <em className="sessarch">{t("session.reading_summary")}</em>}
                            {session.metadataState === "error" && <em className="sessarch">{t("session.summary_unavailable")}</em>}
                          </span>
                        )}
                        {!selection && <SessionPinAction target={session.path} title={rowLabel(session)}
                          pinned={pinned.has(session.path)} enabled={quickActions} disabled={mutations.pending.has(session.path)} onPin={() => mutate(session, "pin")} />}
                        <PeerThreadMark path={session.path} />
                        <SessionTail run={run} at={session.lastActiveAt} unread={session.unread} dot={false} />
                        {!selection && <SessionMoreAction target={session.path} disabled={mutations.pending.has(session.path)}
                          onOpen={(trigger) => openRowMenu(session.path, trigger)} />}
                        {quickActions && !selection && <SessionArchiveAction target={session.path} title={rowLabel(session)} archived={!!session.archived}
                          disabled={mutations.pending.has(session.path) || !!session.runtimeId && liveIds([session.runtimeId]).length > 0} onArchive={() => archive(session)} />}
                        {sessionMenu === session.path && (
                          <SessionMenu
                            ref={sessionMenuPortal}
                            session={session}
                            label={rowLabel(session)}
                            live={!!session.runtimeId && liveIds([session.runtimeId]).length > 0}
                            pinned={pinned.has(session.path)}
                            exporting={busy === "export:" + session.path}
                            autoNaming={busy === "name:" + session.path}
                            onPin={() => mutate(session, "pin")}
                            onMarkRead={session.unread ? () => mutate(session, "read") : undefined}
                            onRename={() => { setSessionMenu(""); onRename(session.path, session.title || session.name); }}
                            onAutoName={() => void autoName(session)}
                            onPause={() => { onPause(session.runtimeId!); setSessionMenu(""); }}
                            onClose={() => {
                              const id = session.runtimeId!;
                              setSessionMenu("");
                              void onClose([id]).catch(onError);
                            }}
                            onArchive={() => archive(session)}
                            onBranch={onBranch && session.runtimeId ? () => { setSessionMenu(""); void onBranch(session.runtimeId!, `${rowLabel(session)} · ${t("common.branch")}`).catch(onError); } : undefined}
                            onCopyInfo={() => { void copyText(sessionInfoText(session, session.workspaceRoot || ws.root)).catch(onError); setSessionMenu(""); }}
                            onExport={(format) => void saveSession(session, format)}
                            keptCount={kept.length} keptOpen={open} onKept={() => { setSpread((prev) => { const next = new Set(prev); if (open) next.delete(session.path); else next.add(session.path); return next; }); setSessionMenu(""); }}
                            onDelete={() => { askDelete(session.path); setSessionMenu(""); }}
                            onMove={(direction) => { setSessionMenu(""); void order.move(session, direction); }}
                            canMove={order.canMove(ws, session)}
                            onMoveTo={() => { setSessionMenu(""); moveTo.request(session, ws.root); }}
                          />
                        )}
                      </div>
                      {kept.length > 0 && (
                        <div className="ws-children" data-open={open ? "" : undefined} data-kids={session.path} inert={!open}>
                        <div className="ws-kept">
                        {kept.map(({ s: copy, version }) =>
                          confirm === copy.path && open ? (
                            <Confirm
                              key={copy.path}
                              what={version ? t("session.delete_this_earlier_version") : t("session.delete_this_recovery_copy")}
                              hint={t("common.deletes_it_together_with_its")}
                              go={t("common.delete")}
                              danger
                              onGo={() => void dropSession(copy)}
                              onCancel={() => setConfirm("")}
                            />
                          ) : (
                            <div
                              data-action-click="session.open"
                              data-action-keydown={["session.open", "session.delete"]}
                              data-target={copy.path}
                              key={copy.path}
                              className="sessrow sesscopy ds-row"
                              role={open ? "treeitem" : "none"}
                              aria-level={3}
                              aria-selected={opening === copy.path}
                              data-on={opening === copy.path ? "" : undefined}
                              data-busy={opening === copy.path ? "" : undefined}
                              onClick={() => void pick(ws, copy)}
                              tabIndex={0}
                              onKeyDown={(ev) => {
                                if (ev.target !== ev.currentTarget) return;
                                if (ev.key === "Enter" || ev.key === " ") {
                                  ev.preventDefault();
                                  void pick(ws, copy);
                                } else if (asksDelete(ev)) {
                                  ev.preventDefault();
                                  askDelete(copy.path);
                                }
                              }}
                            >
                              <span className="ds-lead" />
                              <span className="sesstitle ds-title" title={rowLabel(copy)}>
                                <span>{version ? t("session.earlier_version_n_turns", { n: copy.turns ?? 0 }) : t("session.recovery")}</span>
                              </span>
                              <button
                                className="wsdel"
                                data-action="session.delete"
                                data-target={copy.path}
                                title={t("session.delete_this_session")}
                                aria-label={t("session.delete_this_session")}
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  setConfirm(copy.path);
                                }}
                              >
                                <StudioIcon name="trash" />
                              </button>
                            </div>
                          ),
                        )}
                        </div>
                        </div>
                      )}
                      </Fragment>
                    );
                  })}

                <ListingProgress workspace={ws} searching={searching} onRetry={retry} />
                <SessionPagingMore ws={ws} paging={paged} pagedScope={pagedScope} hidden={hidden}
                  remaining={unloaded(ws, loadedRows(ws.root))} atCap={atCap(loadedRows(ws.root))}
                  onReveal={() => setExpanded((current) => new Set(current).add(ws.root))}
                  onMore={() => void more(ws.root)} />
                  </div>
                  </div>
                )}
              </div>
            );
          })}
          {!otherRows && shownTree.length === 0 && (tree.length > 0 || treeRead && (!!needle || scope !== "all")) && <TreeEmpty settled={tree.every((ws) => ws.countsComplete !== false) && answers(answered, { scope: kernelScope, q: asked })} onRetry={retry} />}
          {tree.length === 0 && (!treeRead || !otherRows && !needle && scope === "all") && (treeRead ? (
            <div className="ws-empty">{t("session.no_folders_yet")}<button className="projects-open" data-action="workspace.add"
              disabled={adder.busy} onClick={() => adder.add()}><StudioIcon name="folder" />{t("session.open_your_first_project")}</button></div>
          ) : (
            <TreeReading onRetry={retry} />
          ))}
          {children}
        </div>
      </div>
      )}
      {editProject.dialog}
    </>
  );
}

// Panes report every round; the tree changes far less often.
export const Workspaces = memo(WorkspacesView);

// Runs that reached "done" since `before`; only a known-then-changed state counts.
export function newlyDone(
  before: Record<string, string>,
  runs: Record<string, { run: string; live: boolean }>,
): string[] {
  const fresh: string[] = [];
  for (const [id, st] of Object.entries(runs)) {
    if (st.run === "done" && before[id] !== undefined && before[id] !== "done") fresh.push(id);
    before[id] = st.run;
  }
  return fresh;
}
