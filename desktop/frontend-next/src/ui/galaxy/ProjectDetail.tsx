import { t } from "../../i18n";
import { useEffect, useMemo, useState } from "react";
import type { GalaxyProject } from "./types";
import { DETECTED_KEYS, INHERITED_KEYS, mergeProjectSettings, projectConfigToSave } from "./galaxy-detail-config";
import "./galaxy-pages.css";

/** Fields the cockpit reads, kept here so the page does not depend on the
 *  exact optionality of the shared wire-derived type. */
interface ProjectView {
  id: string;
  name: string;
  dir?: string;
  group?: string;
  type?: string;
  flavor?: string;
  port?: number | null;
  url?: string;
  contextPath?: string;
  jdk?: string;
  xmx?: string;
  xms?: string;
  vmArgs?: string;
  programArgs?: string;
  buildArgs?: string;
  buildScript?: string;
  enabled?: boolean;
  runnable?: boolean;
  notes?: string;
  warnings?: string[];
  status?: { state?: string; pid?: number | null; since?: string };
  build?: { running?: boolean; stale?: boolean; success?: boolean | null; finishedAt?: string };
  usage?: { count?: number; score?: number };
  metrics?: {
    cpuPercent?: number | null; rssMb?: number | null; threads?: number | null; uptimeSec?: number | null;
    heap?: { usedMb?: number; committedMb?: number; metaUsedMb?: number; gcCount?: number };
    history?: { cpu?: (number | null)[]; rss?: (number | null)[]; heap?: (number | null)[] };
  } | null;
}
const view = (p: GalaxyProject): ProjectView => p as unknown as ProjectView;

/** Mutable subset of the launch configuration shown in the form. */
export interface ProjectSettings {
  enabled?: boolean;
  port?: number | null;
  jdk?: string;
  xmx?: string;
  xms?: string;
  vmArgs?: string;
  programArgs?: string;
  buildArgs?: string;
  notes?: string;
  preLaunchCommand?: string;
  contextPath?: string;
  buildScript?: string;
}

export type ProjectAction =
  | "start" | "stop" | "restart" | "smart" | "build-quick" | "build-full"
  | "build-start" | "build-restart" | "build-full-start" | "build-full-restart" | "cancel-build" | "ping" | "remove";

export interface ProjectDetailProps {
  project: GalaxyProject;
  settings: ProjectSettings;
  /** Global defaults echoed when a star has no per-project override. */
  defaults?: ProjectSettings;
  /** Saved per-project overrides, distinguishing custom from inherited. */
  overrides?: ProjectSettings;
  onAction: (project: GalaxyProject, action: ProjectAction, options?: { clean?: boolean }) => void;
  onSaveSettings?: (project: GalaxyProject, settings: ProjectSettings) => void;
  onOpenLogs?: (project: GalaxyProject) => void;
  /** E wires this to Studio's existing Git board / file editor. */
  onOpenInStudio?: (project: GalaxyProject, area: "git" | "files") => void;
  onBack?: () => void;
}

function isLive(v: ProjectView): boolean {
  const s = v.status?.state;
  return s === "running" || s === "starting";
}
// Only Java launch modes use a JDK, heap and JVM args. Front-end / client
// projects (Vite, uni-app, Electron) ignore them, so showing those fields is
// meaningless — hide them in the detail page.
function isJavaish(v: ProjectView): boolean {
  const kind = (v.flavor || v.type || "").toLowerCase();
  if (["frontend", "uniapp", "electron", "client", "web", "webroot"].includes(kind)) return false;
  return ["boot", "tomcat", "backend", "lib", "aggregate"].includes(kind) || !!v.jdk;
}

// The URL a running dev server actually bound, from the wire field. Prefer the
// live port from status over a stale configured port.
function accessURL(v: ProjectView): string {
  if (v.url) return v.url;
  if (v.port && v.port > 0) return `http://127.0.0.1:${v.port}${v.contextPath && v.contextPath !== "/" ? v.contextPath : ""}`;
  return "";
}
function launchBlocked(v: ProjectView): string {
  if (!v.runnable) return "这个工程没有可执行的启动入口";
  if (v.status?.state === "conflict") return "端口被未纳管进程占用，控制台不会结束它";
  if (v.enabled === false) return "项目未启用，请先在运行配置里打开启用开关";
  if (v.build?.running) return "正在编译，等编译完成后再启动";
  return "";
}

function Sparkline({ values, tone }: { values: (number | null)[]; tone: string }) {
  // Keep missing samples as gaps at their real x position instead of shifting
  // later points left; scale by the series' own peak so heap/RSS show shape.
  const pts = values.map((n, i) => ({ n, i }))
    .filter((p): p is { n: number; i: number } => typeof p.n === "number" && Number.isFinite(p.n));
  const peak = Math.max(1, ...pts.map((p) => p.n));
  const path = pts.length > 1
    ? pts.map(({ n, i }) => `${(i / Math.max(1, values.length - 1)) * 100},${38 - Math.max(0, Math.min(36, (n / peak) * 36))}`).join(" ")
    : "";
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={t("{p0} 趋势", { p0: (tone) })}>
      {path && <polyline points={path} fill="none" stroke="var(--net)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

const fmtUptime = (sec?: number | null) => {
  if (!Number.isFinite(sec ?? NaN)) return "—";
  const s = Math.max(0, Math.round(sec as number));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};

export function ProjectDetail({ project, settings, defaults = {}, overrides = {}, onAction, onSaveSettings, onOpenLogs, onOpenInStudio, onBack }: ProjectDetailProps) {
  const v = useMemo(() => view(project), [project]);
  const overridesSig = JSON.stringify(overrides);
  const defaultsSig = JSON.stringify(defaults);
  const detected: ProjectSettings = { contextPath: v.contextPath || "/", buildScript: v.buildScript || "" };
  const effective = useMemo(
    () => mergeProjectSettings(settings, defaults, overrides),
    [settings.enabled, settings.port, settings.jdk, settings.xmx, settings.xms, settings.vmArgs,
      settings.buildArgs, settings.programArgs, settings.notes, settings.preLaunchCommand,
      settings.contextPath, settings.buildScript, overridesSig, defaultsSig],
  );
  const customOf = (o: ProjectSettings) =>
    new Set<string>([...INHERITED_KEYS, ...DETECTED_KEYS].filter((k) => !!o[k]));
  const [draft, setDraft] = useState<ProjectSettings>(effective);
  const [custom, setCustom] = useState<Set<string>>(() => customOf(overrides));
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyURL = async () => {
    const url = accessURL(v);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = url; document.body.appendChild(ta); ta.select();
      document.execCommand("copy"); ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };
  useEffect(() => { setDraft(effective); setCustom(customOf(overrides)); }, [effective, overridesSig]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.("[data-lifecycle]")) setMenuOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", esc); };
  }, [menuOpen]);

  const running = v.status?.state === "running";
  const live = isLive(v);
  const blocked = launchBlocked(v);
  const busy = !!v.build?.running;
  const primaryLabel = busy ? "编译中…" : running ? (v.build?.stale ? "编译并重启" : "重启") : (v.build?.stale ? "编译并启动" : "启动");
  // A missing CPU sample is "unknown", never 100% load.
  const health = running && v.metrics?.cpuPercent != null
    ? Math.max(0, Math.min(100, Math.round(v.metrics.cpuPercent)))
    : 0;

  const fire = (action: ProjectAction, options?: { clean?: boolean }) => {
    setMenuOpen(false);
    onAction(project, action, options);
  };
  const update = (key: keyof ProjectSettings, value: string | number | null | boolean) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const restoreInherited = (key: keyof ProjectSettings) => {
    setDraft((d) => ({ ...d, [key]: defaults[key] ?? detected[key] ?? "" }));
    setCustom((was) => { const next = new Set(was); next.delete(key); return next; });
  };
  const updateInherited = (key: keyof ProjectSettings, value: string) => {
    if (!value) { restoreInherited(key); return; }
    setDraft((d) => ({ ...d, [key]: value }));
    setCustom((was) => new Set(was).add(key));
  };
  const labelOf = (key: keyof ProjectSettings, label: string) => (
    <span className="studio-galaxy-field-label">
      {label}
      <span className="studio-galaxy-origin" data-custom={custom.has(key) ? "" : undefined}>
        {custom.has(key) ? t("自定义") : t("继承默认")}
      </span>
      {custom.has(key) && <button type="button" className="studio-galaxy-origin-reset"
        data-action="galaxy.detail.restore-inherited" title={t("恢复继承默认值")}
        onClick={(e) => { e.preventDefault(); restoreInherited(key); }}>↺</button>}
    </span>
  );

  return (
    <section className="studio-galaxy-page" data-page="project-detail" aria-label={t("星球档案")}>
      <header className="studio-galaxy-head">
        <div>
          <div className="studio-galaxy-eyebrow">{t("PROJECT · 星球档案")}</div>
          <h1 className="studio-galaxy-title">{v.name}</h1>
          <p className="studio-galaxy-sub studio-galaxy-mono">{v.dir} · {v.port == null ? t("端口未分配") : `:${v.port}`}</p>
          {live && accessURL(v) && (
            <div className="studio-galaxy-access">
              <span className="studio-galaxy-access-label">{t("访问地址")}</span>
              <a className="studio-galaxy-access-url" href={accessURL(v)} target="_blank" rel="noreferrer">{accessURL(v)}</a>
              <button className="studio-galaxy-btn" data-small="true" data-action="galaxy.detail.copy-url" onClick={() => void copyURL()}>{copied ? t("已复制") : t("复制地址")}</button>
            </div>
          )}
        </div>
        <div className="studio-galaxy-detail-actions">
          {onBack && <button className="studio-galaxy-btn" data-tone="ghost" onClick={onBack}>{t("← 返回")}</button>}
          {live && <button className="studio-galaxy-btn" data-tone="danger" disabled={busy} onClick={() => fire("stop")}>{t("停止")}</button>}
          <div className="studio-galaxy-lifecycle" data-lifecycle>
            <button className="studio-galaxy-btn" data-tone="primary" disabled={!!blocked || busy}
              title={blocked || (running ? t("重启：源码有更新时会自动先快速编译") : t("启动：缺少产物或源码有更新时自动先快速编译"))}
              onClick={() => fire(running ? (v.build?.stale ? "build-restart" : "restart") : (v.build?.stale ? "build-start" : "smart"))}>
              {primaryLabel}
            </button>
            <button className="studio-galaxy-btn studio-galaxy-icon-btn" aria-haspopup="menu" aria-expanded={menuOpen}
              aria-label={t("更多启动与编译操作")} disabled={busy && false} onClick={() => setMenuOpen((o) => !o)}>⌄</button>
            {menuOpen && (
              <div className="studio-galaxy-menu" role="menu">
                <div className="studio-galaxy-menu-head">{running ? t("重启与编译") : t("启动与编译")}{t("· 端口与配置保持不变")}</div>
                {busy ? (
                  <button className="studio-galaxy-menu-item" role="menuitem" onClick={() => fire("cancel-build")}>
                    <b>{t("取消编译")}</b><small>{t("停止当前编译任务，不改动正在运行的服务")}</small>
                  </button>
                ) : <>
                  <button className="studio-galaxy-menu-item" role="menuitem" disabled={!!blocked} onClick={() => fire("smart")}>
                    <b>{t("智能")}{running ? t("重启") : t("启动")}</b><small>{t("源码有更新时先快速编译，否则直接使用现有产物")}</small>
                  </button>
                  <button className="studio-galaxy-menu-item" role="menuitem" disabled={!!blocked} onClick={() => fire(running ? "build-restart" : "build-start")}>
                    <b>{t("编译并")}{running ? t("重启") : t("启动")}</b><small>{t("快速编译（跳过 clean）后")}{running ? t("重启") : t("启动")}</small>
                  </button>
                  <button className="studio-galaxy-menu-item" role="menuitem" disabled={!!blocked} onClick={() => fire(running ? "build-full-restart" : "build-full-start", { clean: true })}>
                    <b>{t("完整编译并")}{running ? t("重启") : t("启动")}</b><small>{t("执行 clean 完整构建后")}{running ? t("重启") : t("启动")}</small>
                  </button>
                  <div className="studio-galaxy-menu-sep" />
                  <div className="studio-galaxy-menu-label">{t("仅编译")}</div>
                  <button className="studio-galaxy-menu-item" role="menuitem" onClick={() => fire("build-quick")}>
                    <b>{t("快速编译")}</b><small>{t("跳过 clean 增量构建，不改变运行状态")}</small>
                  </button>
                  <button className="studio-galaxy-menu-item" role="menuitem" onClick={() => fire("build-full", { clean: true })}>
                    <b>{t("完整编译")}</b><small>{t("执行 clean 重新构建，不改变运行状态")}</small>
                  </button>
                </>}
              </div>
            )}
          </div>
          <button className="studio-galaxy-btn" onClick={() => fire("ping")} disabled={v.port == null}>{t("探活")}</button>
          {onOpenLogs && <button className="studio-galaxy-btn" onClick={() => onOpenLogs(project)}>{t("日志")}</button>}
          {onOpenInStudio && <>
            <button className="studio-galaxy-btn" onClick={() => onOpenInStudio(project, "git")}>{t("Git 看板")}</button>
            <button className="studio-galaxy-btn" onClick={() => onOpenInStudio(project, "files")}>{t("文件")}</button>
          </>}
        </div>
      </header>

      {blocked && !live && <div className="studio-galaxy-notice" role="status">⚠ {blocked}</div>}
      {live && !v.status?.since && (
        <div className="studio-galaxy-notice" role="status">
          {t("session.galaxy_detail_external")}
        </div>
      )}
      {!!v.warnings?.length && (
        <section className="studio-galaxy-panel">
          <div className="studio-galaxy-section-head"><h2>{t("告警")}</h2><span className="studio-galaxy-warn">{v.warnings.length}{t("条")}</span></div>
          <ul className="studio-galaxy-warns">{v.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </section>
      )}

      <section className="studio-galaxy-panel" aria-label={t("实时遥测")}>
        <div className="studio-galaxy-section-head">
          <h2>{t("实时遥测")}</h2>
          <span className="studio-galaxy-pill" data-state={v.status?.state}>{v.status?.state ?? "—"}{v.status?.pid ? ` · PID ${v.status.pid}` : ""}</span>
        </div>
        <div className="studio-galaxy-row" style={{ marginBottom: "var(--sp-5)" }}>
          <div className="studio-galaxy-health" data-state={v.status?.state} aria-label={t("健康度 {p0}%", { p0: (health) })}>{health}%</div>
          <span className="studio-galaxy-dim">{t("session.galaxy_cpu_ring_hint")}</span>
        </div>
        <div className="studio-galaxy-metrics">
          <div className="studio-galaxy-metric"><div className="studio-galaxy-metric-k">CPU</div><div className="studio-galaxy-metric-v">{v.metrics?.cpuPercent != null ? v.metrics.cpuPercent.toFixed(1) : "—"}<small> %</small></div></div>
          <div className="studio-galaxy-metric"><div className="studio-galaxy-metric-k">{t("RSS 内存")}</div><div className="studio-galaxy-metric-v">{v.metrics?.rssMb != null ? v.metrics.rssMb.toFixed(0) : "—"}<small> MB</small></div></div>
          <div className="studio-galaxy-metric"><div className="studio-galaxy-metric-k">{t("线程")}</div><div className="studio-galaxy-metric-v">{v.metrics?.threads ?? "—"}</div></div>
          <div className="studio-galaxy-metric"><div className="studio-galaxy-metric-k">{t("运行时长")}</div><div className="studio-galaxy-metric-v">{fmtUptime(v.metrics?.uptimeSec)}</div></div>
          <div className="studio-galaxy-metric"><div className="studio-galaxy-metric-k">{t("堆已用 / 已提交")}</div><div className="studio-galaxy-metric-v">{v.metrics?.heap?.usedMb?.toFixed(0) ?? "—"}<small> / {v.metrics?.heap?.committedMb?.toFixed(0) ?? "—"} MB</small></div></div>
          <div className="studio-galaxy-metric"><div className="studio-galaxy-metric-k">{t("元空间")}</div><div className="studio-galaxy-metric-v">{v.metrics?.heap?.metaUsedMb?.toFixed(0) ?? "—"}<small> MB</small></div></div>
          <div className="studio-galaxy-metric"><div className="studio-galaxy-metric-k">{t("GC 次数")}</div><div className="studio-galaxy-metric-v">{v.metrics?.heap?.gcCount ?? "—"}</div></div>
          <div className="studio-galaxy-metric"><div className="studio-galaxy-metric-k">{t("累计使用")}</div><div className="studio-galaxy-metric-v">{v.usage?.count ?? 0}<small>{t("次 · 活跃")}{(v.usage?.score ?? 0).toFixed(1)}</small></div></div>
        </div>
        <div className="studio-galaxy-trend" style={{ marginTop: "var(--sp-6)" }}>
          <div><div className="studio-galaxy-metric-k">{t("CPU 趋势")}</div><Sparkline values={v.metrics?.history?.cpu ?? []} tone="cpu" /></div>
          <div><div className="studio-galaxy-metric-k">{t("RSS 趋势")}</div><Sparkline values={v.metrics?.history?.rss ?? []} tone="rss" /></div>
          <div><div className="studio-galaxy-metric-k">{t("堆趋势")}</div><Sparkline values={v.metrics?.history?.heap ?? []} tone="heap" /></div>
        </div>
      </section>

      <section className="studio-galaxy-panel">
        <div className="studio-galaxy-section-head">
          <h2>{t("运行配置")}</h2>
          {onSaveSettings && <button className="studio-galaxy-btn" data-small="true"
            onClick={() => onSaveSettings(project, projectConfigToSave(draft, custom))}>{t("保存配置")}</button>}
        </div>
        <div className="studio-galaxy-fields">
          <label className="studio-galaxy-field"><span>{t("启用")}</span>
            <select className="studio-galaxy-select" value={draft.enabled === false ? "off" : "on"} onChange={(e) => update("enabled", e.target.value === "on")}>
              <option value="on">{t("启用")}</option><option value="off">{t("停用")}</option>
            </select>
          </label>
          <label className="studio-galaxy-field"><span>{t("端口")}</span>
            <input className="studio-galaxy-input" type="number" value={draft.port ?? ""} placeholder={t("未分配")}
              onChange={(e) => update("port", e.target.value === "" ? null : Number(e.target.value))} />
          </label>
          {isJavaish(v) && <>
            <label className="studio-galaxy-field">{labelOf("jdk", "JDK")}<input className="studio-galaxy-input" value={draft.jdk ?? ""} onChange={(e) => updateInherited("jdk", e.target.value)} /></label>
            <label className="studio-galaxy-field">{labelOf("xmx", t("最大堆 -Xmx"))}<input className="studio-galaxy-input" value={draft.xmx ?? ""} onChange={(e) => updateInherited("xmx", e.target.value)} /></label>
            <label className="studio-galaxy-field">{labelOf("xms", t("初始堆 -Xms"))}<input className="studio-galaxy-input" value={draft.xms ?? ""} onChange={(e) => updateInherited("xms", e.target.value)} /></label>
            <label className="studio-galaxy-field">{labelOf("vmArgs", t("JVM 参数"))}<input className="studio-galaxy-input" value={draft.vmArgs ?? ""} onChange={(e) => updateInherited("vmArgs", e.target.value)} /></label>
            <label className="studio-galaxy-field">{labelOf("buildArgs", t("编译参数"))}<input className="studio-galaxy-input" value={draft.buildArgs ?? ""} onChange={(e) => updateInherited("buildArgs", e.target.value)} /></label>
          </>}
          <label className="studio-galaxy-field"><span>{t("程序参数")}</span><input className="studio-galaxy-input" value={draft.programArgs ?? ""} onChange={(e) => update("programArgs", e.target.value)} /></label>
          <label className="studio-galaxy-field"><span>{t("备注")}</span><input className="studio-galaxy-input" value={draft.notes ?? ""} onChange={(e) => update("notes", e.target.value)} /></label>
          <label className="studio-galaxy-field" style={{ gridColumn: "1 / -1" }}>
            <span>{t("启动前置指令")}</span>
            <input className="studio-galaxy-input" value={draft.preLaunchCommand ?? ""} placeholder={t("例如：source ~/.nvm/nvm.sh && nvm use 18")} onChange={(e) => update("preLaunchCommand", e.target.value)} />
          </label>
        </div>
        <div className="studio-galaxy-fields" style={{ marginTop: "var(--sp-5)" }}>
          <label className="studio-galaxy-field">{labelOf("contextPath", t("上下文路径"))}
            <input className="studio-galaxy-input" data-action="galaxy.detail.context-path"
              value={draft.contextPath ?? ""} placeholder="/" onChange={(e) => updateInherited("contextPath", e.target.value)} /></label>
          <label className="studio-galaxy-field">{labelOf("buildScript", t("构建脚本"))}
            <input className="studio-galaxy-input" data-action="galaxy.detail.build-script"
              value={draft.buildScript ?? ""} placeholder="—" onChange={(e) => updateInherited("buildScript", e.target.value)} /></label>
          <div className="studio-galaxy-field"><span>{t("源码目录")}</span><span className="studio-galaxy-mono studio-galaxy-truncate">{v.dir || "—"}</span></div>
        </div>
      </section>

      <section className="studio-galaxy-panel">
        <div className="studio-galaxy-section-head"><h2>{t("Git 看板与文件编辑")}</h2><span className="studio-galaxy-dim">{t("由 Studio 承载")}</span></div>
        <div className="studio-galaxy-placeholder">
          <span>{t("Git 提交图与源码编辑沿用 Studio 现有能力，星云页不重复实现。")}</span>
          {onOpenInStudio && <>
            <button className="studio-galaxy-btn" data-small="true" onClick={() => onOpenInStudio(project, "git")}>{t("在 Studio 中打开 Git 看板")}</button>
            <button className="studio-galaxy-btn" data-small="true" onClick={() => onOpenInStudio(project, "files")}>{t("在 Studio 中打开文件")}</button>
          </>}
        </div>
      </section>
    </section>
  );
}
