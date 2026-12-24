import { t } from "../../i18n";
import { reason } from "../../i18n/kernel";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useProjectAliases } from "../projectAlias";
import type { ConsolePort } from "../../port/console";
import type { GalaxyProject } from "./types";
import { mergeProjects } from "./data";
import { GalaxyHome } from "./GalaxyHome";
import { CatalogPage } from "./CatalogPage";
import { ProjectDetail, type ProjectAction } from "./ProjectDetail";
import { ProjectLogs } from "./ProjectLogs";
import { GalaxySettings as GalaxySettingsPage } from "./GalaxySettings";
import { readGalaxyPalette, writeGalaxyPalette, type GalaxyPaletteId } from "./palette";
import { ManualPage } from "./ManualPage";
import { DeviceConfirm, type ConfirmAction } from "./DeviceConfirm";
import "./galaxy-view.css";

type View = "home" | "catalog" | "detail" | "logs" | "settings" | "manual";

// A Reasonix workspace is drawn as a star too, so projects added through
// Studio's own sidebar show up in the galaxy. Its display name is the one the
// user renamed in Studio, not the folder name on disk.
export interface WorkspaceRef { root: string; name?: string; workspaceRoots?: string[]; extraRoots?: string[] }

export interface GalaxyViewProps {
  port: ConsolePort;
  workspaces: WorkspaceRef[];
  onClose: () => void;
  onError?: (message: string) => void;
  onCountChange?: (running: number) => void;
  /** A conversation card asked to open the galaxy focused on one project. */
  focusRequest?: { id: string; nonce: number } | null;
}

/** Every folder a workspace owns, including granted auxiliary folders. */
export function workspaceInspectRoots(workspaces: WorkspaceRef[]): string[] {
  return [...new Set(workspaces.flatMap((w) => [w.root, ...(w.workspaceRoots ?? []), ...(w.extraRoots ?? [])]))];
}

/** Star titles keyed by folder: a multi-folder workspace labels its primary
 *  and granted folders with the same name plus (主)/(辅). */
export function workspaceNameMap(workspaces: WorkspaceRef[], aliases: Record<string, string>): Map<string, string> {
  const map = new Map<string, string>();
  for (const w of workspaces) {
    map.set(w.root, aliases[w.root] || w.name || "");
  }
  // A granted folder may also be remembered as its own workspace. Apply the
  // (主)/(辅) tags in a second pass so the relationship wins over the plain
  // folder name regardless of sidebar order.
  const tagged = new Set<string>();
  for (const w of workspaces) {
    const title = aliases[w.root] || w.name || "";
    const extras = [...new Set((w.extraRoots ?? []).filter((r) => r !== w.root))];
    if (extras.length === 0) continue;
    if (!tagged.has(w.root)) {
      map.set(w.root, `${title}（主）`);
      tagged.add(w.root);
    }
    extras.forEach((extra, i) => {
      if (tagged.has(extra)) return;
      map.set(extra, `${title}（辅${extras.length > 1 ? i + 1 : ""}）`);
      tagged.add(extra);
    });
  }
  return map;
}

/** The full-screen galaxy surface: one place that owns the console port and
 *  routes between the star map and its secondary pages. App only mounts this. */
export function GalaxyView({ port, workspaces, onClose, onError, onCountChange, focusRequest }: GalaxyViewProps) {
  const [view, setView] = useState<View>("home");
  // The galaxy is a full-screen surface; notices raised here must appear in
  // its own corner, not behind it in the window's main toast stack.
  const [notices, setNotices] = useState<{ id: number; text: string }[]>([]);
  const noticeID = useRef(0);
  const report = useCallback((message: string) => {
    const id = ++noticeID.current;
    setNotices((was) => [...was, { id, text: message }].slice(-3));
    onError?.(message);
  }, [onError]);
  useEffect(() => {
    if (!notices.length) return;
    const timer = window.setTimeout(() => setNotices((was) => was.slice(1)), 8000);
    return () => window.clearTimeout(timer);
  }, [notices]);
  const [palette, setPalette] = useState<GalaxyPaletteId>(() => readGalaxyPalette());
  const [projects, setProjects] = useState<GalaxyProject[]>([]);
  // A slow backend stop can outlast several 3s polls. Keep the optimistic
  // stopped state for ids being recalled, and drop out-of-order reload answers
  // so an older "running" snapshot cannot send the star back to orbit.
  const pendingStops = useRef(new Set<string>());
  const [holdingStops, setHoldingStops] = useState<string[]>([]);
  const reloadSeq = useRef(0);
  // The empty-state hint must wait for the first successful read: an empty
  // array before the API answers is "not loaded", not "no projects".
  const [loaded, setLoaded] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [toolchain, setToolchain] = useState<{ tomcat?: string; maven?: string; mavenHomes?: string[]; node?: string; nodeHomes?: string[]; jdks?: Record<string, string> }>({});
  const [logSources, setLogSources] = useState<{ id: string; label: string; path: string; managed: boolean }[]>([]);
  const [logSource, setLogSource] = useState("");
  const [logLines, setLogLines] = useState<{ no: number; text: string }[]>([]);
  const [jobs, setJobs] = useState<{ id: string; action: string; status: string; projectId: string; createdAt: string }[]>([]);
  const selected = projects.find((p) => p.id === selectedId) ?? null;

  const loadSettings = useCallback(async () => {
    try {
      const [s, t] = await Promise.all([port.getSettings(), port.detectToolchain()]);
      setSettings(s as unknown as Record<string, unknown>);
      setToolchain({
        tomcat: t.tomcatHome, maven: t.mavenHome, mavenHomes: t.mavenHomes,
        node: t.nodeBin, nodeHomes: t.nodeHomes,
        jdks: t.jdks,
      });
    } catch {
      // An empty/new home has no settings yet; the form still works with blanks.
    }
  }, [port]);

  // The name the person gave the project in the sidebar wins over the folder
  // name the kernel derives. An alias is display-only and keyed by the same
  // root, so the galaxy shows the same title the rail does.
  const aliases = useProjectAliases();
  const WORKSPACE_ROOTS = useMemo(() => workspaceInspectRoots(workspaces), [workspaces]);
  const NAME_BY_ROOT = useMemo(() => workspaceNameMap(workspaces, aliases), [workspaces, aliases]);

  // Workspace stars come from the kernel's inspect route: real detected type,
  // port, and live status read from process.json — not a front-end placeholder.
  // The user's Studio-renamed display name wins over the detected one.
  const loadWorkspaces = useCallback(async (): Promise<GalaxyProject[]> => {
    // Services started outside the console (a terminal, a script) have no
    // process.json and may not be in the workspace roots at all. Discover them
    // from their listening sockets and inspect their directories too.
    let external: { dir: string; pid: number; port: number }[] = [];
    try {
      external = (await port.externalServices()).services ?? [];
    } catch {
      // A kernel without the probe simply shows no external stars.
    }
    const dirs = [...new Set([...WORKSPACE_ROOTS, ...external.map((s) => s.dir)])];
    if (dirs.length === 0) return [];
    try {
      const res = await port.inspectPaths(dirs);
      return (res.projects ?? []).map((p) => {
        const running = external.find((s) => s.dir === p.dir);
        return {
          ...p,
          source: "workspace" as const,
          // One arm per directory: a session can span a frontend and a backend
          // folder, and grouping them all under one label piles the stars on a
          // single arm so they read as one project.
          group: p.dir || p.id,
          name: NAME_BY_ROOT.get(p.dir)?.trim() || p.name,
          // An external listener is a live service; the inspect route cannot
          // see its process.json, so the socket is the source of truth here.
          ...(running ? {
            status: { ...(p.status ?? {}), state: "running", pid: running.pid },
            port: running.port,
          } : {}),
        } as GalaxyProject;
      });
    } catch {
      return [];
    }
  }, [port, workspaces]);

  const reload = useCallback(async () => {
    const mine = ++reloadSeq.current;
    try {
      const [result, ws] = await Promise.all([port.listProjects(), loadWorkspaces()]);
      // A newer reload began while this one was in flight: its answer is
      // stale and must not flip a recalled star back to running.
      if (mine !== reloadSeq.current) return;
      const merged = mergeProjects(result.projects ?? [], ws);
      // The rail's renamed label wins everywhere: a console star and its
      // workspace twin both show the name the person gave in Studio, not the
      // folder name on disk.
      const named = merged.map((p) => {
        const renamed = NAME_BY_ROOT.get(p.dir)?.trim();
        const base = renamed ? { ...p, name: renamed } : p;
        return pendingStops.current.has(p.id)
          ? { ...base, status: { ...base.status, state: "stopped" as const } }
          : base;
      });
      setProjects(named);
      setWarnings(result.warnings ?? []);
      setLoaded(true);
    } catch (e) {
      if (mine !== reloadSeq.current) return;
      report(reason(e));
      setLoaded(true);
    }
  }, [port, loadWorkspaces, NAME_BY_ROOT, report]);

  // Log viewer: load sources when a project is selected, then poll the tail of
  // the active source so the panel follows a live process.
  const loadLogs = useCallback(async () => {
    if (!selected) return;
    try {
      const res = await port.logSources(selected.id);
      const srcs = res.sources ?? [];
      setLogSources(srcs);
      setLogSource((cur) => (cur && srcs.some((s) => s.id === cur)) ? cur : (srcs[0]?.id ?? ""));
    } catch (e) {
      report(reason(e));
    }
  }, [port, selected, onError]);

  const refreshTail = useCallback(async () => {
    const src = logSources.find((s) => s.id === logSource);
    if (!src?.path) return;
    try {
      const text = await port.logTail(src.path, 400);
      const rows = text.split("\n").filter((l) => l.length > 0);
      setLogLines(rows.map((t, i) => ({ no: i + 1, text: t })));
    } catch {
      // A log that has not been created yet is simply empty.
      setLogLines([]);
    }
  }, [port, logSources, logSource]);

  useEffect(() => {
    if (view !== "logs") return;
    void loadLogs();
    void port.listJobs().then(setJobs).catch(() => {});
    const timer = window.setInterval(() => void refreshTail(), 1500);
    return () => window.clearInterval(timer);
  }, [view, loadLogs, refreshTail, port]);

  useEffect(() => {
    void reload();
    void loadSettings();
    // Vite/Maven launches take a couple of seconds; poll so status, port and
    // metrics (all read from the kernel's process.json) become live.
    const timer = window.setInterval(() => void reload(), 3000);
    // A launch/recall emits a burst of kernel events (job queued/started/
    // succeeded, process changes). Reloading on every one of them rebuilds the
    // whole project list — and the dock — several times in a second, which reads as
    // a shudder when only one row actually changed. Coalesce the burst into a
    // single reload shortly after the last event.
    let eventTimer = 0;
    const unsubscribe = port.subscribeEvents(() => {
      window.clearTimeout(eventTimer);
      eventTimer = window.setTimeout(() => void reload(), 140);
    });
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(eventTimer);
      unsubscribe();
    };
  }, [port, reload, loadSettings]);

  useEffect(() => {
    // A jump card may be clicked while the galaxy sits on another page; bring
    // the star map back so the focus request can land on a visible star.
    if (focusRequest && view !== "home") setView("home");
  }, [focusRequest, view]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (confirm) setConfirm(null);
        else if (view !== "home") setView("home");
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirm, view, onClose]);

  const act = useCallback(
    async (id: string, action: "start" | "stop" | "restart") => {
      const p = projects.find((x) => x.id === id);
      // Reflect the click now: a launch takes an orbit slot and a recall frees
      // one immediately, instead of waiting for the next 2-3s status poll.
      const optimistic = action === "start" ? "starting" : action === "stop" ? "stopped" : null;
      if (action === "stop") {
        pendingStops.current.add(id);
        setHoldingStops([...pendingStops.current]);
      }
      if (optimistic && p) {
        setProjects((prev) => prev.map((x) => x.id === id
          ? { ...x, status: { ...x.status, state: optimistic } }
          : x));
      }
      try {
        if (p?.source === "workspace") {
          if (!p.dir) throw new Error("This workspace has no directory to launch");
          if (action === "start") await port.startPath(p.dir);
          else if (action === "stop") await port.stopPath(p.dir);
          else await port.restartPath(p.dir);
        } else if (action === "start") await port.startProject(id);
        else if (action === "stop") await port.stopProject(id);
        else await port.restartProject(id);
        // The kernel is the source of truth: process.json + inspect give the
        // real port, PID, status and metrics. Re-read it after every action.
        await reload();
      } catch (e) {
        // Refused by the kernel — put the real state back so the count tells
        // the truth about what is actually in orbit.
        if (optimistic && p) {
          setProjects((prev) => prev.map((x) => x.id === id ? p : x));
        }
        report(reason(e));
      } finally {
        if (action === "stop") {
          pendingStops.current.delete(id);
          setHoldingStops([...pendingStops.current]);
        }
      }
    },
    [port, projects, reload, report],
  );

  const onLaunchId = useCallback((id: string) => void act(id, "start"), [act]);
  const onRecallId = useCallback((id: string) => void act(id, "stop"), [act]);
  // Remember where a detail/log page was opened from so 返回 goes back to that
  // list (catalog) instead of always jumping to the star map.
  const detailFrom = useRef<View>("home");
  const openDetail = useCallback((id: string) => { detailFrom.current = view; setSelectedId(id); setView("detail"); }, [view]);
  const openLogs = useCallback((id: string) => { detailFrom.current = view; setSelectedId(id); setView("logs"); }, [view]);
  const backFromDetail = useCallback(() => setView(detailFrom.current), []);

  const onDetailAction = useCallback(
    (project: GalaxyProject, action: ProjectAction) => {
      if (action === "start") void act(project.id, "start");
      else if (action === "stop") void act(project.id, "stop");
      else if (action === "restart" || action === "smart") void act(project.id, "restart");
      else if (action === "ping") {
        void port.ping(project.id)
          .then((r) => report(r.ok ? `${project.name}: 端口可达` : `${project.name}: 端口未响应`))
          .catch((e: unknown) => report(String(e)));
      } else if (action.startsWith("build")) {
        void port.buildProject(project.id, { quick: action === "build-quick" || action === "build-start" }).then(reload).catch((e: unknown) => report(String(e)));
      } else {
        report("Action not available from this surface: " + action);
      }
    },
    [act, port, reload, onError],
  );

  const running = projects.filter((p) => p.status?.state === "running" || p.status?.state === "starting").length;
  const home = projects.filter((p) => p.status?.state === "stopped").length;
  const uses = projects.reduce((n, p) => n + (p.usage?.count ?? 0), 0);

  // Entrance is staged: the star field shows first, the stars fade in on the
  // canvas, then the top bar, quick rail and hint arrive one after another.
  // The attribute drives CSS delays; it is dropped once the sequence finishes
  // so it can replay the next time the galaxy is opened.
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setEntering(false);
      return;
    }
    const timer = window.setTimeout(() => setEntering(false), 1100);
    return () => window.clearTimeout(timer);
  }, []);

  // Keep the sidebar badge in lock-step with this surface; report every count
  // change instead of waiting for App's slower independent poll.
  useEffect(() => { onCountChange?.(running); }, [running, onCountChange]);

  return (
    <div className="studio-galaxy-view" data-entering={entering ? "" : undefined} role="dialog" aria-label="Project galaxy" aria-modal="true">
      <header className="studio-galaxy-view-bar">
        <span className="studio-galaxy-view-brand">{t("星云 · Project Galaxy")}</span>
        <nav className="studio-galaxy-view-tabs" aria-label="Galaxy pages">
          <button className="studio-galaxy-back" data-action="console.galaxy.back" title={t("返回 Studio")} onClick={onClose}>{t("← 返回")}</button>
          <button data-action="console.galaxy.home" className={view === "home" ? "on" : ""} onClick={() => setView("home")}>{t("星系")}</button>
          <button data-action="console.galaxy.catalog" className={view === "catalog" ? "on" : ""} onClick={() => setView("catalog")}>{t("目录")}</button>
          <button data-action="console.galaxy.settings" className={view === "settings" ? "on" : ""} onClick={() => setView("settings")}>{t("设置")}</button>
          <button data-action="console.galaxy.manual" className={view === "manual" ? "on" : ""} onClick={() => setView("manual")}>{t("手册")}</button>
        </nav>
        <span className="studio-galaxy-view-stat">{t("母港")}{home}{t("· 在轨")}{running}{t("· 累计")}{uses}{t("次")}</span>
        <button className="studio-galaxy-view-close" data-action="console.galaxy.close" aria-label="Close" onClick={onClose}>×</button>
      </header>
      {warnings.length > 0 && view === "home" ? (
        <p className="studio-galaxy-view-warning" role="status">{warnings.join("；")}</p>
      ) : null}
      <div className="studio-galaxy-view-body">
        {view === "home" && (
          <GalaxyHome
            projects={projects}
            loaded={loaded}
            theme={palette}
            holdingStops={holdingStops}
            onLaunch={onLaunchId}
            onRecall={onRecallId}
            onOpenDetail={openDetail}
            onOpenLogs={openLogs}
            focusRequest={focusRequest}
          />
        )}
        {view === "catalog" && (
          <CatalogPage
            projects={projects}
            onLaunch={(p) => void act(p.id, "start")}
            onRecall={(p) => void act(p.id, "stop")}
            onOpenDetail={(p) => openDetail(p.id)}
            onOpenLogs={(p) => openLogs(p.id)}
            onLaunchAll={() => void Promise.all(projects.filter((p) => p.runnable && p.status?.state === "stopped").map((p) => act(p.id, "start")))}
            onRecallAll={() => void Promise.all(projects.filter((p) => p.status?.state === "running").map((p) => act(p.id, "stop")))}
          />
        )}
        {view === "detail" && selected && (
          <ProjectDetail
            project={selected}
            settings={{
              enabled: selected.enabled, port: selected.port, jdk: selected.jdk,
              xmx: selected.xmx, xms: selected.xms, vmArgs: selected.vmArgs,
              programArgs: selected.programArgs, buildArgs: selected.buildArgs, notes: selected.notes,
              preLaunchCommand: selected.preLaunchCommand,
            }}
            onAction={onDetailAction}
            onOpenLogs={() => openLogs(selected.id)}
            onSaveSettings={(p, cfg) => void port.saveProjectConfig(p.id, cfg as unknown as Record<string, unknown>)
              .then(() => { report(t("配置已保存")); return reload(); })
              .catch((e: unknown) => report(String(e)))}
            onBack={backFromDetail}
          />
        )}
        {view === "logs" && selected && (
          <ProjectLogs
            project={selected}
            sources={logSources.map((s) => ({ id: s.id, label: s.label, path: s.path, managed: s.managed }))}
            lines={logLines}
            onSelectSource={(s) => setLogSource(s.id)}
            onBack={backFromDetail}
          />
        )}
        {view === "settings" && (
          <GalaxySettingsPage
            settings={settings as never}
            toolchain={toolchain}
            palette={palette}
            onPalette={(id) => { setPalette(id); writeGalaxyPalette(id); }}
            onSave={(s) => void port.saveSettings(s as never)
              .then(() => { setSettings(s as unknown as Record<string, unknown>); return Promise.all([reload(), loadSettings()]); })
              .catch((e: unknown) => report(String(e)))}
            onSaveSettings={(s) => void port.saveSettings(s as never)
              .catch((e: unknown) => report(String(e)))}
            onPreviewFolder={(path) => void port.previewFolder(path)
              .then((r) => report(t("预览 {p0}: 发现 {p1} 个项目", { p0: (path), p1: (r.count) })))
              .catch((e: unknown) => report(String(e)))}
          />
        )}
        {view === "manual" && (
          <ManualPage stats={{ projects: projects.length, running, totalUses: uses }} onOpenSettings={() => setView("settings")} />
        )}
        {jobs.length > 0 && view === "home" && (
          <div className="studio-galaxy-jobs" aria-label={t("任务账本")}>
            {jobs.slice(0, 5).map((j) => (
              <span key={j.id} className={`studio-galaxy-job ${j.status}`} title={j.id}>
                {j.action} · {j.status}
              </span>
            ))}
          </div>
        )}
      </div>
      {notices.length > 0 && (
        <div className="studio-galaxy-notices" role="status" aria-label={t("星云提示")}>
          {notices.map((n) => (
            <div key={n.id} className="studio-galaxy-notice" data-action="galaxy.notice-dismiss" data-target={String(n.id)}
              onClick={() => setNotices((was) => was.filter((x) => x.id !== n.id))}>
              <span>{n.text}</span>
              <button type="button" aria-label={t("common.close")} onClick={(e) => { e.stopPropagation(); setNotices((was) => was.filter((x) => x.id !== n.id)); }}>×</button>
            </div>
          ))}
        </div>
      )}
      <DeviceConfirm
        pending={confirm}
        onCancel={() => setConfirm(null)}
        onConfirm={(a) => { setConfirm(null); void act(a.projectId, a.action); }}
      />
    </div>
  );
}

export default GalaxyView;
