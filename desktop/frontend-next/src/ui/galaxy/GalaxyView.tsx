import { t } from "../../i18n";
import { reason } from "../../i18n/kernel";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useProjectAliases } from "../projectAlias";
import type { ConsolePort } from "../../port/console";
import type { GalaxyMetrics, GalaxyProject, LogSource } from "./types";
import { mergeProjects } from "./data";
import { GalaxyHome } from "./GalaxyHome";
import type { GalaxyCanvasHandle } from "./GalaxyCanvas";
import { CatalogPage } from "./CatalogPage";
import { ProjectDetail, type ProjectAction } from "./ProjectDetail";
import { ProjectLogs } from "./ProjectLogs";
import { GalaxySettings as GalaxySettingsPage } from "./GalaxySettings";
import { readGalaxyPalette, writeGalaxyPalette, type GalaxyPaletteId } from "./palette";
import { ManualPage } from "./ManualPage";
import { DeviceConfirm, type ConfirmAction } from "./DeviceConfirm";
import "./galaxy-view.css";

type View = "home" | "catalog" | "detail" | "logs" | "settings" | "manual";

// A workspace is drawn as a star too, named as the user renamed it in Studio.
export interface WorkspaceRef { root: string; name?: string; workspaceRoots?: string[]; extraRoots?: string[] }

/** A TCP listener with the cwd of its owning PID (the authoritative owner). */
export interface ExternalListener { dir: string; pid: number; port: number; project?: boolean }

/** Marker of the port-conflict warning rendered below; the filter and the
 *  message share this one definition so a copy change moves both together. */
const PORT_CONFLICT_MARKER = "端口";
const METRICS_HISTORY_LIMIT = 60;

type LogSourceView = LogSource;
type MetricPoint = { cpu: number | null; rss: number | null; heap: number | null };
type LogTailState = {
  key: string; lines: { no: number; text: string }[];
  status: "idle" | "loading" | "ok" | "empty" | "error"; reason?: string;
};

const asNumber = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v : null;

/** Normalize the kernel's live metrics sample (port.metrics returns unknown). */
function normalizeMetrics(raw: unknown): GalaxyMetrics | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const h = m.heap && typeof m.heap === "object" ? m.heap as Record<string, unknown> : null;
  return {
    pid: asNumber(m.pid) ?? 0,
    cpuPercent: asNumber(m.cpuPercent),
    rssMb: asNumber(m.rssMb),
    threads: asNumber(m.threads),
    uptimeSec: asNumber(m.uptimeSec),
    heap: h ? {
      usedMb: asNumber(h.usedMb) ?? 0, committedMb: asNumber(h.committedMb) ?? 0,
      metaUsedMb: asNumber(h.metaUsedMb) ?? 0, metaMaxMb: asNumber(h.metaMaxMb) ?? 0,
      gcCount: asNumber(h.gcCount) ?? 0,
    } : null,
    history: { cpu: [], rss: [], heap: [] },
  };
}

let lastSnapshot: { key: string; projects: GalaxyProject[]; warnings: string[] } | null = null;

/** Clear the stale-while-revalidate snapshot (test helper). */
export function clearGalaxySnapshotCache(): void { lastSnapshot = null; }

const normDir = (s: string) => s.trim().replace(/\/+$/, "").toLowerCase();

function sameDir(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  return normDir(a) === normDir(b);
}

function dirLabel(dir: string): string {
  return dir.trim().replace(/\/+$/, "").split("/").pop() || dir;
}

/** Keep a workspace star's running state only when its own PID is alive or a
 *  listener's cwd belongs to its directory; another owner on the same port
 *  becomes conflict, never running. */
export function resolveWorkspaceProject(
  p: GalaxyProject,
  listeners: ExternalListener[],
  probeOK: boolean,
): GalaxyProject {
  const own = listeners.find((l) => sameDir(l.dir, p.dir) && (p.port == null || l.port === p.port))
    ?? listeners.find((l) => sameDir(l.dir, p.dir));
  if (own) {
    return {
      ...p,
      port: own.port,
      status: { ...(p.status ?? { state: "stopped", listening: false }), state: "running", pid: own.pid, listening: true },
      warnings: (p.warnings ?? []).filter((w) => !w.includes(PORT_CONFLICT_MARKER)),
    };
  }
  // A recorded process.json start time proves this project's own PID is alive.
  if (p.status?.state === "running" && p.status.since) return p;
  // The kernel already curled the port and found this project's own name in
  // the response: it is running elsewhere, not a foreign port collision.
  if (p.status?.externalMatch) return p;
  if (!probeOK || p.status?.state !== "running") return p;
  // No own PID or cwd: inspectPaths inherited PortOwners() from a foreign
  // service listening on the same port. Show conflict with the occupant.
  const occupant = listeners.find((l) => l.port === p.port && !sameDir(l.dir, p.dir))
    ?? listeners.find((l) => l.pid === p.status.pid);
  const ownerPID = occupant?.pid ?? p.status.pid;
  const port = p.port ?? occupant?.port;
  const who = occupant ? `${dirLabel(occupant.dir)} (PID ${occupant.pid})` : `其他进程 (PID ${ownerPID})`;
  return {
    ...p,
    status: { ...p.status, state: "conflict", pid: undefined, owners: ownerPID ? [ownerPID] : undefined, listening: true },
    warnings: [...(p.warnings ?? []), `${PORT_CONFLICT_MARKER} ${port} 被 ${who} 占用`],
  };
}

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

/** Star titles keyed by folder: a primary keeps its own name, while a granted
 *  auxiliary folder is named after its primary plus (辅) so it stays
 *  identifiable even when launched on its own. The planet/moon relationship
 *  itself is carried by workspaceParentMap. */
export function workspaceNameMap(workspaces: WorkspaceRef[], aliases: Record<string, string>): Map<string, string> {
  const map = new Map<string, string>();
  for (const w of workspaces) {
    map.set(w.root, aliases[w.root] || w.name || "");
  }
  const tagged = new Set<string>();
  for (const w of workspaces) {
    const title = aliases[w.root] || w.name || "";
    const extras = [...new Set((w.extraRoots ?? []).filter((r) => r !== w.root))];
    if (extras.length === 0) continue;
    tagged.add(w.root);
    extras.forEach((extra, i) => {
      if (tagged.has(extra)) return;
      map.set(extra, `${title}（辅${extras.length > 1 ? i + 1 : ""}）`);
      tagged.add(extra);
    });
  }
  return map;
}

/** Auxiliary folders of a workspace orbit their primary folder's star instead
 *  of taking a slot of their own. Returns satelliteId -> hostId. */
export function workspaceParentMap(workspaces: WorkspaceRef[], projects: readonly GalaxyProject[]): Map<string, string> {
  const byDir = new Map<string, GalaxyProject>();
  for (const p of projects) {
    const key = normDir(p.dir);
    if (!byDir.has(key)) byDir.set(key, p);
  }
  const parents = new Map<string, string>();
  for (const w of workspaces) {
    const host = byDir.get(normDir(w.root));
    if (!host) continue;
    for (const extra of w.extraRoots ?? []) {
      const sat = byDir.get(normDir(extra));
      if (sat && sat.id !== host.id && !parents.has(sat.id)) parents.set(sat.id, host.id);
    }
  }
  return parents;
}

/** Attach the derived parentId to workspace projects without mutating the
 *  inspect response. */
export function withWorkspaceParents(workspaces: WorkspaceRef[], projects: GalaxyProject[]): GalaxyProject[] {
  const parents = workspaceParentMap(workspaces, projects);
  return projects.map((p) => parents.has(p.id) ? { ...p, parentId: parents.get(p.id) } : p);
}

// The star map only re-renders when a project's identity, label, port or live
// state actually changes. A periodic scan that returns the same list must not
// rebuild the canvas slots or restart flight animations.
function sameProjects(a: readonly GalaxyProject[], b: readonly GalaxyProject[]): boolean {
  if (a.length !== b.length) return false;
  const sig = (p: GalaxyProject) => [
    p.id, p.name, p.port ?? "", p.status?.state ?? "", p.status?.pid ?? "",
    p.status?.externalMatch ? 1 : 0,
    p.usage?.count ?? "", p.usage?.score ?? "", p.build?.running ? 1 : 0,
    p.type ?? "", p.group ?? "", p.enabled === false ? 0 : 1,
    p.parentId ?? "", p.dependsOn?.join(",") ?? "",
  ].join("|");
  for (let i = 0; i < a.length; i++) if (sig(a[i]) !== sig(b[i])) return false;
  return true;
}

/** Auxiliary folders to launch alongside their primary project. */
export function auxStartTargets(projects: readonly GalaxyProject[], id: string): GalaxyProject[] {
  const live = (p: GalaxyProject) => p.status?.state === "running" || p.status?.state === "starting";
  return projects.filter((p) => p.parentId === id && !live(p));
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
  const lastWorkspace = useRef<GalaxyProject[]>([]);
  // The empty-state hint must wait for the first successful read: an empty
  // array before the API answers is "not loaded", not "no projects".
  const [loaded, setLoaded] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [stopAllArmed, setStopAllArmed] = useState(false);
  const canvasRef = useRef<GalaxyCanvasHandle>(null);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [toolchain, setToolchain] = useState<{ tomcat?: string; maven?: string; mavenHomes?: string[]; node?: string; nodeHomes?: string[]; jdks?: Record<string, string> }>({});
  const [logSources, setLogSources] = useState<LogSourceView[]>([]);
  const [logSource, setLogSource] = useState("");
  const [logTail, setLogTail] = useState<LogTailState>({ key: "", lines: [], status: "idle" });
  const [telemetry, setTelemetry] = useState<{ id: string; metrics: GalaxyMetrics | null; history: MetricPoint[] }>({
    id: "", metrics: null, history: [],
  });
  const logSourcesSeq = useRef(0);
  const tailSeq = useRef(0);
  const metricsSeq = useRef(0);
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
    let external: ExternalListener[] = [];
    let probeOK = true;
    try {
      external = (await port.externalServices()).services ?? [];
    } catch {
      probeOK = false;
    }
    const dirs = [...new Set([...WORKSPACE_ROOTS, ...external.filter((s) => s.project !== false).map((s) => s.dir)])];
    if (dirs.length === 0) return [];
    try {
      const res = await port.inspectPaths(dirs);
      const projects = (res.projects ?? []).map((p) => resolveWorkspaceProject({
        ...p,
        source: "workspace" as const,
        // One arm per directory: a session can span a frontend and a backend
        // folder, and grouping them all under one label piles the stars on a
        // single arm so they read as one project.
        group: p.dir || p.id,
        name: NAME_BY_ROOT.get(p.dir)?.trim() || p.name,
      } as GalaxyProject, external, probeOK));
      return withWorkspaceParents(workspaces, projects);
    } catch {
      return [];
    }
  }, [port, workspaces, WORKSPACE_ROOTS, NAME_BY_ROOT]);

  const reload = useCallback(async (full = true) => {
    const mine = ++reloadSeq.current;
    const key = WORKSPACE_ROOTS.join("|");
    try {
      // A periodic poll only reads the kernel's live project list. Replacing
      // the star list twice per cycle (console first, then merged workspace)
      // made stars blink; rescanning sockets and directories every 3s did too.
      const [result, ws] = await Promise.all([
        port.listProjects(),
        full ? loadWorkspaces() : Promise.resolve(lastWorkspace.current),
      ]);
      if (mine !== reloadSeq.current) return;
      if (full) lastWorkspace.current = ws;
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
      setProjects((prev) => sameProjects(prev, named) ? prev : named);
      setWarnings(result.warnings ?? []);
      lastSnapshot = { key, projects: named, warnings: result.warnings ?? [] };
      setLoaded(true);
    } catch (e) {
      if (mine !== reloadSeq.current) return;
      report(reason(e));
      setLoaded(true);
    }
  }, [port, loadWorkspaces, WORKSPACE_ROOTS, NAME_BY_ROOT, report]);

  // Log viewer: load sources when a project is selected, then poll the tail of
  // the active source so the panel follows a live process. All effect inputs
  // are primitives: a fresh sources array must never re-trigger source
  // discovery (that loop starved the tail poll and left real logs invisible).
  const reportRef = useRef(report);
  reportRef.current = report;
  const loadLogs = useCallback(async (id: string) => {
    const mine = ++logSourcesSeq.current;
    try {
      const res = await port.logSources(id);
      if (mine !== logSourcesSeq.current) return;
      const srcs = ((res.sources ?? []) as LogSourceView[]).map((s) => ({ ...s }));
      setLogSources(srcs);
      setLogSource((cur) => (cur && srcs.some((s) => s.id === cur)) ? cur : (srcs[0]?.id ?? ""));
    } catch (e) {
      if (mine !== logSourcesSeq.current) return;
      reportRef.current(reason(e));
    }
  }, [port]);

  const activeSource = logSources.find((s) => s.id === logSource);
  const activePath = activeSource?.path ?? "";
  const tailKey = `${selectedId}\0${logSource}\0${activePath}`;
  const tailKeyRef = useRef("");
  tailKeyRef.current = tailKey;

  const refreshTail = useCallback(async (key: string, path: string, src?: LogSourceView) => {
    const mine = ++tailSeq.current;
    try {
      const text = await port.logTail(path, 400);
      if (mine !== tailSeq.current || tailKeyRef.current !== key) return;
      const rows = text.split("\n").filter((l) => l.length > 0);
      if (rows.length > 0) {
        setLogTail({ key, lines: rows.map((t, i) => ({ no: i + 1, text: t })), status: "ok" });
        return;
      }
      // The backend returns "" for an empty/missing file and for a read
      // failure. logSources' size/mtime lets the viewer tell them apart.
      if (src && (src.size ?? 0) > 0) {
        setLogTail({ key, lines: [], status: "error", reason: t("session.galaxy_log_read_failed") });
      } else {
        setLogTail({ key, lines: [], status: "empty" });
      }
    } catch (e) {
      if (mine !== tailSeq.current || tailKeyRef.current !== key) return;
      setLogTail({ key, lines: [], status: "error", reason: reason(e) });
    }
  }, [port]);

  useEffect(() => {
    if (view !== "logs" || !selectedId) {
      ++logSourcesSeq.current;
      ++tailSeq.current;
      setLogSources([]);
      setLogSource("");
      setLogTail({ key: "", lines: [], status: "idle" });
      return;
    }
    void loadLogs(selectedId);
    void port.listJobs().then(setJobs).catch(() => {});
  }, [view, selectedId, loadLogs, port]);

  useEffect(() => {
    tailKeyRef.current = tailKey;
    if (view !== "logs" || !activePath) {
      ++tailSeq.current;
      setLogTail((prev) => prev.key === tailKey && prev.status === "idle"
        ? prev : { key: tailKey, lines: [], status: "idle" });
      return;
    }
    ++tailSeq.current;
    setLogTail((prev) => prev.key === tailKey && prev.status !== "idle"
      ? prev : { key: tailKey, lines: [], status: "loading" });
    void refreshTail(tailKey, activePath, activeSource);
    const timer = window.setInterval(() => void refreshTail(tailKey, activePath, activeSource), 1500);
    return () => window.clearInterval(timer);
  }, [view, tailKey, activePath, activeSource, refreshTail]);

  const logEmptyNotice = useMemo(() => {
    if (logTail.key !== tailKey || (logTail.status !== "empty" && logTail.status !== "error")) return null;
    if (logTail.status === "error") return logTail.reason ?? t("session.galaxy_log_check_permission");
    const external = selected?.status?.state === "running" && !selected.status.since;
    if (external && activeSource?.managed) {
      return t("session.galaxy_log_external");
    }
    if (activeSource && activeSource.size === 0) return t("session.galaxy_log_empty_waiting");
    return t("session.galaxy_log_missing");
  }, [logTail, tailKey, activeSource, selected?.status?.state, selected?.status?.since]);

  // Toolchain detection is only needed on the settings page; keeping it out of
  // first paint removes ~75-165ms of JDK/Maven/Node probing from every open.
  useEffect(() => {
    if (view === "settings") void loadSettings();
  }, [view, loadSettings]);

  useEffect(() => {
    // Repeat opens paint the last known stars immediately while a fresh probe
    // runs in the background; 3s polling keeps the status accurate.
    const snap = lastSnapshot;
    if (snap && snap.key === WORKSPACE_ROOTS.join("|")) {
      setProjects(snap.projects);
      setWarnings(snap.warnings);
      setLoaded(true);
    }
    void reload();
    // Vite/Maven launches take a couple of seconds; poll so status, port and
    // metrics (all read from the kernel's process.json) become live.
    const timer = window.setInterval(() => void reload(false), 3000);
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

  // Live telemetry is sampled directly from port.metrics while the user is on
  // the detail or logs page. inspectPaths' cached metrics are stale (periodic
  // reload(false) no longer rescans directories), and the kernel's SampleMetrics
  // never carries history, so the bounded aligned history is kept here.
  const telemetryActive = (view === "detail" || view === "logs") && !!selected
    && (selected.status?.state === "running" || selected.status?.state === "starting");
  useEffect(() => {
    const id = selected?.id ?? "";
    if (!telemetryActive || !id) {
      ++metricsSeq.current;
      setTelemetry((prev) => !prev.id && !prev.metrics && !prev.history.length ? prev : { id: "", metrics: null, history: [] });
      return;
    }
    const seq = ++metricsSeq.current;
    setTelemetry((prev) => prev.id === id ? prev : { id, metrics: null, history: [] });
    const sample = async () => {
      try {
        const raw = await port.metrics(id);
        if (seq !== metricsSeq.current) return;
        const m = normalizeMetrics(raw);
        setTelemetry((prev) => {
          if (prev.id !== id) return prev;
          const point: MetricPoint = {
            cpu: m?.cpuPercent ?? null,
            rss: m?.rssMb ?? null,
            heap: m?.heap?.usedMb ?? null,
          };
          const history = [...prev.history, point].slice(-METRICS_HISTORY_LIMIT);
          return {
            id,
            metrics: m ? {
              ...m,
              history: {
                cpu: history.map((h) => h.cpu),
                rss: history.map((h) => h.rss),
                heap: history.map((h) => h.heap),
              },
            } : null,
            history,
          };
        });
      } catch {
        // A sample may fail while the process starts or exits; keep the last
        // reading instead of inventing numbers.
      }
    };
    void sample();
    const timer = window.setInterval(() => void sample(), 2000);
    return () => { ++metricsSeq.current; window.clearInterval(timer); };
  }, [port, telemetryActive, selected?.id]);

  const detailProject = useMemo(
    () => (selected && telemetry.id === selected.id && telemetry.metrics)
      ? { ...selected, metrics: telemetry.metrics }
      : selected,
    [selected, telemetry.id, telemetry.metrics],
  );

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
      // Launching a primary also starts its stopped auxiliary folders so the
      // planet and its moons fly to orbit together; an aux can still be
      // started on its own by clicking its own star.
      const aux = action === "start" ? auxStartTargets(projects, id) : [];
      const originals = new Map([p, ...aux].filter((x): x is GalaxyProject => !!x).map((x) => [x.id, x]));
      // Reflect the click now: a launch takes an orbit slot and a recall frees
      // one immediately, instead of waiting for the next 2-3s status poll.
      const optimistic = action === "start" ? "starting" : action === "stop" ? "stopped" : null;
      if (action === "stop") {
        pendingStops.current.add(id);
        setHoldingStops([...pendingStops.current]);
      }
      if (optimistic) {
        setProjects((prev) => prev.map((x) => originals.has(x.id)
          ? { ...x, status: { ...x.status, state: optimistic } }
          : x));
      }
      const startOne = async (x: GalaxyProject) => {
        if (x.source === "workspace") {
          if (!x.dir) throw new Error("This workspace has no directory to launch");
          await port.startPath(x.dir);
        } else await port.startProject(x.id);
      };
      try {
        if (action === "start") {
          await Promise.all([
            p ? startOne(p) : port.startProject(id),
            ...aux.map((x) => startOne(x).catch((e: unknown) => report(reason(e)))),
          ]);
        } else if (p?.source === "workspace") {
          if (!p.dir) throw new Error("This workspace has no directory to launch");
          if (action === "stop") await port.stopPath(p.dir);
          else await port.restartPath(p.dir);
        } else if (action === "stop") await port.stopProject(id);
        else await port.restartProject(id);
        // The kernel is the source of truth: process.json + inspect give the
        // real port, PID, status and metrics. Re-read it after every action.
        await reload();
      } catch (e) {
        // Refused by the kernel — put the real state back so the count tells
        // the truth about what is actually in orbit.
        if (optimistic) {
          setProjects((prev) => prev.map((x) => originals.get(x.id) ?? x));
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

  useEffect(() => {
    if (!stopAllArmed) return;
    const timer = window.setTimeout(() => setStopAllArmed(false), 3000);
    return () => window.clearTimeout(timer);
  }, [stopAllArmed]);

  const stopAll = useCallback(async () => {
    const live = projects.filter((p) => p.status?.state === "running" || p.status?.state === "starting");
    if (live.length === 0) return;
    canvasRef.current?.pulseRecall();
    const results = await Promise.allSettled(live.map((p) =>
      p.source === "workspace"
        ? (p.dir ? port.stopPath(p.dir) : Promise.reject(new Error("This workspace has no directory to recall")))
        : port.stopProject(p.id)));
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    if (failed) report(reason(failed.reason));
    await reload();
  }, [projects, port, reload, report]);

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
        void port.buildProject(project.id, { quick: action === "build-quick" || action === "build-start" }).then(() => reload()).catch((e: unknown) => report(String(e)));
      } else {
        report("Action not available from this surface: " + action);
      }
    },
    [act, port, reload, onError],
  );

  const running = projects.filter((p) => p.status?.state === "running" || p.status?.state === "starting").length;
  const conflictWarnings = useMemo(
    () => projects.filter((p) => p.status?.state === "conflict").map((p) => `${p.name}: ${(p.warnings ?? []).join("；")}`),
    [projects],
  );
  const home = projects.filter((p) => p.status?.state === "stopped").length;
  const uses = projects.reduce((n, p) => n + (p.usage?.count ?? 0), 0);
  const groups = new Set(projects.map((p) => p.group).filter(Boolean)).size;
  const satellites = projects.filter((p) => p.parentId).length;

  // Entrance is staged: star field, then stars, then navigation chrome.
  // Dropped when done so it can replay the next time the galaxy opens.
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
        <div className="studio-galaxy-view-brand" data-testid="galaxy-brand">
          <span className="studio-galaxy-name">PROJECT <span>{t("星图")}</span></span>
        </div>
        <nav className="studio-galaxy-view-tabs" aria-label="Galaxy pages">
          <button className="studio-galaxy-back" data-action="console.galaxy.back" title={t("session.galaxy_back_workspace")} onClick={onClose}>{t("session.galaxy_back_workspace")}</button>
          <button data-action="console.galaxy.home" className={view === "home" ? "on" : ""} aria-current={view === "home" ? "page" : undefined} onClick={() => setView("home")}>{t("星系")}</button>
          <button data-action="console.galaxy.catalog" className={view === "catalog" ? "on" : ""} aria-current={view === "catalog" ? "page" : undefined} onClick={() => setView("catalog")}>{t("目录")}</button>
          <button data-action="console.galaxy.settings" className={view === "settings" ? "on" : ""} aria-current={view === "settings" ? "page" : undefined} onClick={() => setView("settings")}>{t("设置")}</button>
          <button data-action="console.galaxy.manual" className={view === "manual" ? "on" : ""} aria-current={view === "manual" ? "page" : undefined} onClick={() => setView("manual")}>{t("手册")}</button>
        </nav>
        <span className="studio-galaxy-view-stat">{t("母港")}{home}{t("· 在轨")}{running}{t("· 累计")}{uses}{t("次")}</span>
        {running > 0 && (
          <button className="studio-galaxy-view-stopall" data-action="console.galaxy.stop-all"
            data-armed={stopAllArmed ? "" : undefined} title={t("session.galaxy_stop_all")}
            onClick={() => { if (stopAllArmed) { setStopAllArmed(false); void stopAll(); } else setStopAllArmed(true); }}>
            {stopAllArmed ? t("session.galaxy_stop_all_confirm") : t("session.galaxy_stop_all")}
          </button>
        )}
      </header>
      {warnings.length + conflictWarnings.length > 0 && view === "home" ? (
        <p className="studio-galaxy-view-warning" role="status">{[...warnings, ...conflictWarnings].join("；")}</p>
      ) : null}
      <div className="studio-galaxy-view-body">
        {view === "home" && (
          <GalaxyHome
            projects={projects}
            loaded={loaded}
            theme={palette}
            canvasRef={canvasRef}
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
        {view === "detail" && detailProject && (
          <ProjectDetail
            project={detailProject}
            settings={{
              enabled: detailProject.enabled, port: detailProject.port, jdk: detailProject.jdk,
              xmx: detailProject.xmx, xms: detailProject.xms, vmArgs: detailProject.vmArgs,
              programArgs: detailProject.programArgs, buildArgs: detailProject.buildArgs, notes: detailProject.notes,
              preLaunchCommand: detailProject.preLaunchCommand,
            }}
            onAction={onDetailAction}
            onOpenLogs={() => openLogs(detailProject.id)}
            onSaveSettings={(p, cfg) => void port.saveProjectConfig(p.id, cfg as unknown as Record<string, unknown>)
              .then(() => { report(t("配置已保存")); return reload(); })
              .catch((e: unknown) => report(String(e)))}
            onBack={backFromDetail}
          />
        )}
        {view === "logs" && selected && (
          <ProjectLogs
            key={selected.id}
            project={selected}
            sources={logSources.map((s) => ({ id: s.id, label: s.label, path: s.path, managed: s.managed }))}
            lines={logTail.key === tailKey ? logTail.lines : []}
            notice={logEmptyNotice ?? undefined}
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
          <ManualPage stats={{ projects: projects.length, groups, running, totalUses: uses, satellites, conflicts: conflictWarnings.length }} onOpenSettings={() => setView("settings")} />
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
