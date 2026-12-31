import type {
  BuildOptions,
  ConsoleEvent,
  GalaxyJob,
  GalaxyProject,
  GalaxySettings,
  ProjectsView,
  Toolchain,
} from "../ui/galaxy/types";

// All routes are relative to the studio origin. The kernel's CSRF guard asks
// for application/json on writes, the same convention SseHttp/SseHub use;
// same-origin credentials keep the browser session cookie on every call.
const BASE = "/console";

/** The console half of the Studio API: projects, settings and event feed. */
export interface ConsolePort {
  listProjects(): Promise<{ projects: GalaxyProject[]; warnings?: string[] }>;
  startProject(id: string): Promise<void>;
  startPath(path: string, confirm?: boolean): Promise<void>;
  stopPath(path: string, confirm?: boolean): Promise<void>;
  restartPath(path: string, confirm?: boolean): Promise<void>;
  stopProject(id: string): Promise<void>;
  restartProject(id: string): Promise<void>;
  buildProject(id: string, opts?: BuildOptions): Promise<void>;
  listJobs(projectId?: string): Promise<GalaxyJob[]>;
  logSources(id: string): Promise<{ sources: { id: string; label: string; path: string; managed: boolean }[] }>;
  logTail(path: string, lines?: number): Promise<string>;
  ping(id: string): Promise<{ ok: boolean }>;
  metrics(id: string): Promise<unknown>;
  syncHot(id: string): Promise<void>;
  previewFolder(path: string): Promise<{ path: string; count: number; projects: { name: string; rel: string; type: string }[] }>;
  inspectPaths(paths: string[]): Promise<{ projects: GalaxyProject[] }>;
  externalServices(): Promise<{ services: { dir: string; pid: number; port: number }[] }>;
  getSettings(): Promise<GalaxySettings>;
  saveSettings(settings: GalaxySettings): Promise<void>;
  getProjectConfig(id: string): Promise<Record<string, unknown>>;
  saveProjectConfig(id: string, config: Record<string, unknown>): Promise<void>;
  syncQuickCommands(commands: Record<string, unknown>): Promise<void>;
  quickCommands(): Promise<Record<string, unknown>>;
  syncWorkspaceRoots(roots: string[]): Promise<void>;
  detectToolchain(): Promise<Toolchain>;
  subscribeEvents(cb: (event: ConsoleEvent) => void): () => void;
}

type Refusal = { code?: string; error?: string };

/** Console-port HTTP transport, mirroring SseHttp's refusal handling. */
export class SseConsolePort implements ConsolePort {
  constructor(private readonly base: string = BASE) {}

  // The kernel routes the action before the id so a slash-bearing id
  // (folderId/rel) can be a multi-segment {id...} wildcard.
  private actionPath(action: string, id: string): string {
    return `${this.base}/projects/${action}/${id.split("/").map(encodeURIComponent).join("/")}`;
  }

  private async fail(path: string, res: Response): Promise<never> {
    const raw = (await res.text().catch(() => "")).trim();
    let body: Refusal | null = null;
    try {
      const parsed: unknown = raw === "" ? null : JSON.parse(raw);
      if (parsed && typeof parsed === "object") body = parsed as Refusal;
    } catch {
      // Plain text, which is the whole message.
    }
    const detail = body?.error || raw.slice(0, 400);
    throw new Error(detail || `${path}: ${res.status}`);
  }

  private async get<T>(path: string): Promise<T> {
    const res = await fetch(path, { credentials: "same-origin" });
    if (!res.ok) await this.fail(path, res);
    return (await res.json()) as T;
  }

  private async post(path: string, body?: unknown): Promise<void> {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) await this.fail(path, res);
  }

  private async postJSON<T>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) await this.fail(path, res);
    return (await res.json()) as T;
  }

  private async put<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(path, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
    if (!res.ok) await this.fail(path, res);
    return (await res.json()) as T;
  }

  async listProjects(): Promise<ProjectsView> {
    return this.get<ProjectsView>(`${this.base}/projects`);
  }

  startProject(id: string): Promise<void> {
    return this.post(this.actionPath("start", id));
  }

  startPath(path: string, confirm = false): Promise<void> {
    return this.post(`${this.base}/launch`, { path, confirm });
  }

  stopPath(path: string, confirm = false): Promise<void> {
    return this.post(`${this.base}/recall`, { path, confirm });
  }

  restartPath(path: string, confirm = false): Promise<void> {
    return this.post(`${this.base}/restart-path`, { path, confirm });
  }

  stopProject(id: string): Promise<void> {
    return this.post(this.actionPath("stop", id));
  }

  restartProject(id: string): Promise<void> {
    return this.post(this.actionPath("restart", id));
  }

  buildProject(id: string, opts: BuildOptions = {}): Promise<void> {
    return this.post(this.actionPath("build", id), opts);
  }

  async listJobs(projectId?: string): Promise<GalaxyJob[]> {
    const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    const view = await this.get<{ jobs?: GalaxyJob[] }>(`${this.base}/jobs${q}`);
    return view.jobs ?? [];
  }

  logSources(id: string): Promise<{ sources: { id: string; label: string; path: string; managed: boolean }[] }> {
    return this.get(`${this.base}/logs/${id.split("/").map(encodeURIComponent).join("/")}`);
  }

  async logTail(path: string, lines = 300): Promise<string> {
    const q = new URLSearchParams({ path, lines: String(lines) });
    const res = await fetch(`${this.base}/logs/tail?${q}`, { credentials: "same-origin" });
    if (!res.ok) await this.fail("logTail", res);
    return res.text();
  }

  ping(id: string): Promise<{ ok: boolean }> {
    return this.postJSON(`${this.base}/ping/${id.split("/").map(encodeURIComponent).join("/")}`);
  }

  metrics(id: string): Promise<unknown> {
    return this.get(`${this.base}/metrics/${id.split("/").map(encodeURIComponent).join("/")}`);
  }

  async syncHot(id: string): Promise<void> {
    await this.post(`${this.base}/sync/${id.split("/").map(encodeURIComponent).join("/")}`);
  }

  previewFolder(path: string): Promise<{ path: string; count: number; projects: { name: string; rel: string; type: string }[] }> {
    return this.postJSON(`${this.base}/folders/preview`, { path });
  }

  async inspectPaths(paths: string[]): Promise<{ projects: GalaxyProject[] }> {
    return this.postJSON(`${this.base}/inspect`, { paths });
  }

  async externalServices(): Promise<{ services: { dir: string; pid: number; port: number }[] }> {
    return this.get(`${this.base}/external`);
  }

  async getSettings(): Promise<GalaxySettings> {
    const view = await this.get<{ settings?: GalaxySettings }>(`${this.base}/settings`);
    if (!view.settings) throw new Error("/console/settings: answer carried no settings");
    return view.settings;
  }

  async saveSettings(settings: GalaxySettings): Promise<void> {
    await this.put(`${this.base}/settings`, settings);
  }

  async getProjectConfig(id: string): Promise<Record<string, unknown>> {
    return this.get(`${this.base}/config/${id.split("/").map(encodeURIComponent).join("/")}`);
  }

  async saveProjectConfig(id: string, config: Record<string, unknown>): Promise<void> {
    await this.put(`${this.base}/config/${id.split("/").map(encodeURIComponent).join("/")}`, config);
  }

  async syncQuickCommands(commands: Record<string, unknown>): Promise<void> {
    await this.put(`${this.base}/quick-commands`, commands);
  }

  async quickCommands(): Promise<Record<string, unknown>> {
    return await this.get<Record<string, unknown>>(`${this.base}/quick-commands`);
  }

  async syncWorkspaceRoots(roots: string[]): Promise<void> {
    await this.put(`${this.base}/workspace-roots`, roots);
  }

  async detectToolchain(): Promise<Toolchain> {
    return this.get<Toolchain>(`${this.base}/toolchain`);
  }

  // EventSource cannot send custom headers, so the session cookie rides on the
  // same-origin request. The port owns the stream so callers only hand over a
  // callback and get an unsubscribe function.
  subscribeEvents(cb: (event: ConsoleEvent) => void): () => void {
    const source = new EventSource(`${this.base}/events`);
    const onMessage = (ev: MessageEvent<string>) => {
      if (!ev.data) return;
      try {
        cb(JSON.parse(ev.data) as ConsoleEvent);
      } catch {
        cb({ kind: "message", text: ev.data });
      }
    };
    source.onmessage = onMessage;
    return () => source.close();
  }
}
