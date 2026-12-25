// Frontend mirror of internal/console/wire.go. Field names and shapes follow
// the Go structs so a JSON payload can be handed straight to these types.
// Optional wire fields are optional here; a missing field is not an empty one.

export type ProjectSource = "console" | "workspace";
export type ProjectState = "stopped" | "starting" | "running" | "conflict";
export type ProjectType = "boot" | "tomcat" | "lib" | "aggregate" | "unknown" | "web" | "webroot" | "frontend" | "backend" | "client" | "uniapp" | "electron";
export type ProjectMode = "tomcat" | "boot" | "web" | "webroot";
export type JobAction = "start" | "stop" | "restart" | "build" | "quick";
export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface GalaxyStatus {
  state: ProjectState;
  pid?: number | null;
  listening: boolean;
  owners?: number[];
  since?: string;
  /** A foreign listener whose response carried this project's own name. */
  externalMatch?: boolean;
}

export interface GalaxyUsage {
  count: number;
  lastAt?: string;
  score?: number;
}

export interface GalaxyHeapUsage {
  usedMb: number;
  committedMb: number;
  metaUsedMb: number;
  metaMaxMb: number;
  gcCount: number;
}

export interface GalaxyMetricsHistory {
  cpu: (number | null)[];
  rss: (number | null)[];
  heap: (number | null)[];
}

export interface GalaxyMetrics {
  pid: number;
  cpuPercent?: number | null;
  rssMb?: number | null;
  threads?: number | null;
  uptimeSec?: number | null;
  heap?: GalaxyHeapUsage | null;
  history: GalaxyMetricsHistory;
}

export interface GalaxyBuildState {
  running: boolean;
  startedAt?: string;
  finishedAt?: string;
  success?: boolean | null;
  exitCode?: number | null;
  stale?: boolean;
  builtAt?: string;
  newestSourceAt?: string;
  lastSuccessAt?: string;
}

export interface GalaxyAppInfo {
  port?: number | null;
  contextPath?: string;
  profile?: string;
  source?: string;
}

export interface GalaxyWebInfo {
  port?: number | null;
  devScript: string;
  buildScript: string;
  name: string;
  /** package.json dev/start/serve scripts — one project may have several environments. */
  runScripts?: string[];
}

export interface GalaxyLegacyInfo {
  webRoot: string;
  sourceDir?: string;
  confDir?: string;
  classesReady: boolean;
  libCount: number;
}

export interface GalaxyStaticSyncState {
  enabled: boolean;
  available: boolean;
  watching: boolean;
  polling: boolean;
  restartRequired: boolean;
  reason?: string;
  lastSyncedAt?: string;
  lastFile?: string;
  syncedCount: number;
  error?: string;
}

/** One star in either galaxy. Workspaces reuse this shape with source="workspace". */
export interface GalaxyProject {
  id: string;
  source: ProjectSource;
  group: string;
  folderId?: string;
  folderPath?: string;
  rel?: string;
  name: string;
  dir: string;
  type: ProjectType | string;
  /** Finer classification for composite workspaces (frontend/backend/client/uniapp/electron). */
  flavor?: ProjectType | string;
  enabled: boolean;
  runnable: boolean;
  mode?: ProjectMode | string;
  port?: number | null;
  contextPath?: string;
  jdk?: string;
  jdkHome?: string;
  xmx?: string;
  xms?: string;
  vmArgs?: string;
  programArgs?: string;
  buildArgs?: string;
  buildScript?: string;
  notes?: string;
  preLaunchCommand?: string;
  workspaceRoot?: string;
  url?: string;
  warnings?: string[];
  /** Project ids this project depends on (mirrors Go wire DependsOn). */
  dependsOn?: string[];
  /** This star orbits the given host planet instead of owning a slot. */
  parentId?: string;
  app?: GalaxyAppInfo;
  web?: GalaxyWebInfo | null;
  legacy?: GalaxyLegacyInfo | null;
  usage: GalaxyUsage;
  status: GalaxyStatus;
  build?: GalaxyBuildState;
  metrics?: GalaxyMetrics | null;
  staticSyncState?: GalaxyStaticSyncState;
}

export interface GalaxyFolder {
  id: string;
  name: string;
  path: string;
  enabled: boolean;
}

/** Mirrors internal/console/store.go Settings. */
export interface GalaxySettings {
  host: string;
  port: number;
  tomcatBindAddress?: string;
  folders: GalaxyFolder[];
  extraProjects: string[];
  tomcatHome: string;
  mavenHome: string;
  mavenHomes?: string[];
  nodeHome: string;
  nodeHomes?: string[];
  jdks: Record<string, string>;
  defaultJdk: string;
  defaultVmArgs: string;
  defaultXmx: string;
  defaultXms: string;
  defaultBuildArgs: string;
  startWaitMs: number;
  stopTimeoutMs: number;
}

/** Mirrors internal/console/platform.go Toolchain (detected suggestions). */
export interface Toolchain {
  javaHome: string;
  mavenHome: string;
  mavenHomes?: string[];
  nodeBin: string;
  nodeHomes?: string[];
  tomcatHome: string;
  jdks: Record<string, string>;
}

export interface GalaxyJob {
  id: string;
  projectId: string;
  action: JobAction | string;
  status: JobStatus | string;
  createdAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  cancelable: boolean;
  result?: unknown;
  error?: { message: string; code?: string; status?: number; detail?: unknown };
}

/** Mirrors internal/console/telemetry.go LogSource. */
export interface LogSource {
  id: string;
  label: string;
  path: string;
  managed: boolean;
  dir?: string;
  size?: number;
  mtime?: string;
}

/** A console event frame; the wire shape is intentionally open-ended. */
export interface ConsoleEvent {
  type?: string;
  kind?: string;
  projectId?: string;
  action?: JobAction | string;
  status?: JobStatus | string;
  text?: string;
  at?: string;
  [key: string]: unknown;
}

export interface BuildOptions {
  clean?: boolean;
  goals?: string;
  quick?: boolean;
}

export interface ProjectsView {
  projects: GalaxyProject[];
  warnings?: string[];
  jobCounts?: Record<string, number>;
}
