import { t } from "../../i18n";
import { useMemo, useState } from "react";
import type { GalaxyProject } from "./types";
import "./galaxy-pages.css";

/** The console/wire fields this page reads. Kept local so the page is robust
 *  while the shared GalaxyProject type is still being assembled in the port
 *  layer; it never widens the props type the caller has to satisfy. */
interface ProjectView {
  id: string;
  name: string;
  dir?: string;
  rel?: string;
  group?: string;
  folderId?: string;
  type?: string;
  mode?: string;
  port?: number | null;
  notes?: string;
  warnings?: string[];
  enabled?: boolean;
  runnable?: boolean;
  usage?: { count?: number; score?: number; lastAt?: string };
  status?: { state?: string; pid?: number | null };
  build?: { running?: boolean; stale?: boolean };
}
const view = (p: GalaxyProject): ProjectView => p as unknown as ProjectView;

export interface CatalogPageProps {
  projects: GalaxyProject[];
  onLaunch: (project: GalaxyProject) => void;
  onRecall: (project: GalaxyProject) => void;
  onOpenDetail: (project: GalaxyProject) => void;
  /** Row-level log button; E wires this to the project-logs page. */
  onOpenLogs?: (project: GalaxyProject) => void;
  /** Optional batch actions; hidden when not supplied. */
  onLaunchAll?: () => void;
  onRecallAll?: () => void;
}

type GroupMode = "folder" | "type";
type StatusFilter = "all" | "running" | "starting" | "stopped" | "conflict" | "building" | "unrunnable";
type SortKey = "live" | "active" | "uses" | "name" | "port" | "recent" | "status";

const STATUS_DEFS: { id: Exclude<StatusFilter, "all">; label: string }[] = [
  { id: "running", label: "运行中 Running" },
  { id: "starting", label: "启动中 Starting" },
  { id: "stopped", label: "停泊 Docked" },
  { id: "conflict", label: "端口冲突 Conflict" },
  { id: "building", label: "编译中 Building" },
  { id: "unrunnable", label: "不可运行 Unrunnable" },
];
const SORT_DEFS: { id: SortKey; label: string }[] = [
  { id: "live", label: "运行优先" },
  { id: "active", label: "活跃度" },
  { id: "uses", label: "使用次数" },
  { id: "name", label: "名称" },
  { id: "port", label: "端口" },
  { id: "recent", label: "最近使用" },
  { id: "status", label: "状态" },
];
const TYPE_ORDER = ["boot", "tomcat", "web", "webroot", "lib", "aggregate", "unknown"];
const TYPE_LABEL: Record<string, string> = {
  boot: "Spring Boot", tomcat: "Tomcat WAR", web: "前端工程", webroot: "传统 WebRoot",
  lib: "公共库", aggregate: "Maven 聚合", unknown: "未识别", workspace: "工作区",
};

function bucket(p: ProjectView): Exclude<StatusFilter, "all"> {
  if (p.build?.running) return "building";
  const state = p.status?.state ?? "stopped";
  if (state === "running" || state === "starting" || state === "conflict") return state;
  if (!p.runnable) return "unrunnable";
  return "stopped";
}
const inOrbit = (p: ProjectView) => p.status?.state === "running" || p.status?.state === "starting";
const canLaunch = (p: ProjectView) => p.runnable !== false && p.enabled !== false && p.status?.state !== "conflict" && !p.build?.running;

/** Running → starting → building → everything else; ties keep the original active order. */
const RUN_PRIORITY: Record<Exclude<StatusFilter, "all">, number> = {
  running: 0, starting: 1, building: 2, conflict: 3, stopped: 3, unrunnable: 3,
};
const runPriority = (p: ProjectView) => RUN_PRIORITY[bucket(p)];
const compareActive = (x: ProjectView, y: ProjectView) =>
  (y.usage?.score ?? 0) - (x.usage?.score ?? 0) ||
  (y.usage?.count ?? 0) - (x.usage?.count ?? 0) ||
  x.name.localeCompare(y.name);

function matches(p: ProjectView, q: string): boolean {
  if (!q) return true;
  return [p.name, p.id, String(p.port ?? ""), p.notes ?? "", p.dir ?? "", p.rel ?? "", p.group ?? ""]
    .some((v) => v.toLowerCase().includes(q));
}

function ago(lastAt?: string): string {
  if (!lastAt) return "—";
  const t = Date.parse(lastAt);
  if (!Number.isFinite(t)) return "—";
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 1) return "刚刚";
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.round(hours / 24)} 天前`;
}

interface Section { id: string; label: string; hint: string; projects: GalaxyProject[]; rank: number; priority: number }

export function CatalogPage({ projects, onLaunch, onRecall, onOpenDetail, onOpenLogs, onLaunchAll, onRecallAll }: CatalogPageProps) {
  const [search, setSearch] = useState("");
  const [groupMode, setGroupMode] = useState<GroupMode>("folder");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [types, setTypes] = useState<string[]>([]);
  const [sort, setSort] = useState<SortKey>("live");

  const statusCounts = useMemo(() => {
    const out: Record<Exclude<StatusFilter, "all">, number> = {
      running: 0, starting: 0, stopped: 0, conflict: 0, building: 0, unrunnable: 0,
    };
    for (const p of projects) out[bucket(view(p))]++;
    return out;
  }, [projects]);

  const typeScope = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => (status === "all" || bucket(view(p)) === status) && matches(view(p), q));
  }, [projects, search, status]);

  const typeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of typeScope) {
      const t = view(p).type ?? "unknown";
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return counts;
  }, [typeScope]);

  const maxScore = useMemo(() => Math.max(1, ...projects.map((p) => view(p).usage?.score ?? 0)), [projects]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const picked = new Set(types);
    const list = projects.filter((p) => {
      const v = view(p);
      if (picked.size && !picked.has(v.type ?? "unknown")) return false;
      if (status !== "all" && bucket(v) !== status) return false;
      return matches(v, q);
    });
    const recent = (p: ProjectView) => {
      const t = p.usage?.lastAt ? Date.parse(p.usage.lastAt) : NaN;
      return Number.isFinite(t) ? t : 0;
    };
    return [...list].sort((a, b) => {
      const x = view(a), y = view(b);
      switch (sort) {
        case "live": return runPriority(x) - runPriority(y) || compareActive(x, y);
        case "uses": return (y.usage?.count ?? 0) - (x.usage?.count ?? 0) || (y.usage?.score ?? 0) - (x.usage?.score ?? 0);
        case "name": return x.name.localeCompare(y.name) || x.id.localeCompare(y.id);
        case "port": return (x.port ?? Number.MAX_SAFE_INTEGER) - (y.port ?? Number.MAX_SAFE_INTEGER);
        case "recent": return recent(y) - recent(x);
        case "status": return bucket(x).localeCompare(bucket(y)) || x.name.localeCompare(y.name);
        default: return compareActive(x, y);
      }
    });
  }, [projects, search, status, types, sort]);

  const sections = useMemo(() => {
    const buckets = new Map<string, Section>();
    for (const p of filtered) {
      const v = view(p);
      const key = groupMode === "folder" ? (v.folderId || v.group || "—") : (v.type ?? "unknown");
      let section = buckets.get(key);
      if (!section) {
        section = groupMode === "folder"
          ? { id: `folder:${key}`, label: v.group || t("未分组"), hint: v.dir ? v.dir.slice(0, v.dir.length - (v.rel || "").length) : "", projects: [], rank: 0, priority: 3 }
          : { id: `type:${key}`, label: TYPE_LABEL[v.type ?? "unknown"] ?? (v.type ?? "unknown"), hint: "", projects: [], rank: TYPE_ORDER.indexOf(v.type ?? "unknown"), priority: 3 };
        buckets.set(key, section);
      }
      section.projects.push(p);
      section.priority = Math.min(section.priority, runPriority(v));
    }
    return [...buckets.values()].sort((a, b) => {
      const byGroup = groupMode === "type" ? a.rank - b.rank : a.label.localeCompare(b.label) || a.id.localeCompare(b.id);
      return sort === "live" ? a.priority - b.priority || byGroup : byGroup;
    });
  }, [filtered, groupMode, sort]);

  const toggleType = (id: string) => setTypes((prev) => prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]);
  const shownTypes = TYPE_ORDER.filter((t) => (typeCounts.get(t) ?? 0) > 0 || types.includes(t));
  const runningCount = statusCounts.running;
  const stoppedCount = statusCounts.stopped;
  const launchable = projects.filter((p) => canLaunch(view(p)));
  const liveCount = statusCounts.running + statusCounts.starting;

  return (
    <section className="studio-galaxy-page" data-page="catalog" aria-label={t("星图目录")}>
      <header className="studio-galaxy-head">
        <div>
          <div className="studio-galaxy-eyebrow">{t("CATALOG · 星图目录")}</div>
          <h1 className="studio-galaxy-title">{t("星图目录")}</h1>
          <p className="studio-galaxy-sub">{t("把星系摊平成表格：搜索、分组、筛选与排序，每个端口一眼看清。")}</p>
        </div>
        <div className="studio-galaxy-row">
          {onLaunchAll && <button className="studio-galaxy-btn" data-tone="good" disabled={!launchable.length} onClick={onLaunchAll}>{t("启动全部")}</button>}
          {onRecallAll && <button className="studio-galaxy-btn" data-tone="danger" disabled={!liveCount} onClick={onRecallAll}>{t("停止全部")}</button>}
        </div>
      </header>

      <section className="studio-galaxy-panel" aria-label={t("目录工具栏")}>
        <div className="studio-galaxy-row">
          <div className="studio-galaxy-row" role="group" aria-label={t("分组视图")}>
            <button className="studio-galaxy-chip" aria-pressed={groupMode === "folder"} onClick={() => setGroupMode("folder")}>{t("按文件夹")}</button>
            <button className="studio-galaxy-chip" aria-pressed={groupMode === "type"} onClick={() => setGroupMode("type")}>{t("按类型")}</button>
          </div>
          <label className="studio-galaxy-row">
            <span className="studio-galaxy-dim">{t("排序")}</span>
            <select className="studio-galaxy-select" aria-label={t("排序方式")} value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              {SORT_DEFS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
        </div>

        <div className="studio-galaxy-row" style={{ marginTop: "var(--sp-5)" }} role="group" aria-label={t("类型筛选，可多选")}>
          <span className="studio-galaxy-dim">{t("类型")}</span>
          <button className="studio-galaxy-chip" aria-pressed={types.length === 0} onClick={() => setTypes([])}>
            {t("全部")}<span className="studio-galaxy-count">{typeScope.length}</span>
          </button>
          {shownTypes.map((t) => (
            <button key={t} className="studio-galaxy-chip" aria-pressed={types.includes(t)} onClick={() => toggleType(t)}>
              {TYPE_LABEL[t] ?? t}<span className="studio-galaxy-count">{typeCounts.get(t) ?? 0}</span>
            </button>
          ))}
        </div>

        <div className="studio-galaxy-row" style={{ marginTop: "var(--sp-4)" }} role="group" aria-label={t("状态筛选")}>
          <span className="studio-galaxy-dim">{t("状态")}</span>
          <button className="studio-galaxy-chip" aria-pressed={status === "all"} onClick={() => setStatus("all")}>
            {t("全部")}<span className="studio-galaxy-count">{projects.length}</span>
          </button>
          {STATUS_DEFS.map((s) => (
            <button key={s.id} className="studio-galaxy-chip" aria-pressed={status === s.id} onClick={() => setStatus(s.id)}>
              {s.label}<span className="studio-galaxy-count">{statusCounts[s.id]}</span>
            </button>
          ))}
        </div>

        <div className="studio-galaxy-row" style={{ marginTop: "var(--sp-4)" }}>
          <label className="studio-galaxy-catalog-search">
            <span aria-hidden="true">⌕</span>
            <input className="studio-galaxy-input" type="search" value={search}
              placeholder={t("搜索名称、id、端口、备注或目录…")} aria-label={t("搜索项目")}
              onChange={(e) => setSearch(e.target.value)} />
            {search && <button className="studio-galaxy-btn studio-galaxy-icon-btn" data-small="true" onClick={() => setSearch("")} aria-label={t("清空搜索")}>×</button>}
          </label>
        </div>
      </section>

      <div className="studio-galaxy-summary" aria-live="polite">
        <span>{t("共")} <b>{projects.length}</b> {t("个")}</span><i className="studio-galaxy-sep" />
        <span>{t("运行中")} <b className="studio-galaxy-good">{runningCount}</b></span><i className="studio-galaxy-sep" />
        <span>{t("停泊")} <b>{stoppedCount}</b></span><i className="studio-galaxy-sep" />
        <span>{t("当前显示")} <b>{filtered.length}</b></span><i className="studio-galaxy-sep" />
        <span>{t(groupMode === "folder" ? "文件夹" : "类型")} <b>{sections.length}</b> {t("个")}</span>
      </div>

      <section className="studio-galaxy-panel studio-galaxy-table-wrap" aria-label={t("项目表格")}>
        <table className="studio-galaxy-table">
          <thead><tr>
            <th>{t("项目")}</th>
            {groupMode === "type" && <th>{t("归属")}</th>}
            <th>{t("类型")}</th><th>{t("状态")}</th><th>{t("端口")}</th><th>{t("使用次数")}</th><th>{t("活跃度")}</th><th>{t("最近使用")}</th><th>{t("操作")}</th>
          </tr></thead>
          <tbody>
            {sections.map((section) => (
              <GroupRows key={section.id} section={section} groupMode={groupMode} maxScore={maxScore}
                onLaunch={onLaunch} onRecall={onRecall} onOpenDetail={onOpenDetail} onOpenLogs={onOpenLogs} />
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && (
          <div className="studio-galaxy-empty">
            <strong>{projects.length ? t("没有匹配的项目") : t("星图里还没有项目")}</strong>
            <span>{t("换一个关键词，或放宽类型与状态筛选。")}</span>
          </div>
        )}
      </section>
    </section>
  );
}

function GroupRows({ section, groupMode, maxScore, onLaunch, onRecall, onOpenDetail, onOpenLogs }: {
  section: Section; groupMode: GroupMode; maxScore: number;
  onLaunch: CatalogPageProps["onLaunch"]; onRecall: CatalogPageProps["onRecall"];
  onOpenDetail: CatalogPageProps["onOpenDetail"]; onOpenLogs?: CatalogPageProps["onOpenLogs"];
}) {
  return <>
    <tr className="studio-galaxy-group">
      <td colSpan={groupMode === "type" ? 9 : 8}>
        <span className="studio-galaxy-group-name">{section.label}</span>
        {" · "}{section.projects.length} {t("个")}
        {section.hint && <span className="studio-galaxy-mono studio-galaxy-dim studio-galaxy-truncate" title={section.hint}>　{section.hint}</span>}
      </td>
    </tr>
    {section.projects.map((p) => {
      const v = view(p);
      const live = inOrbit(v);
      const width = v.usage?.score && v.usage.score > 0 ? `${Math.max(4, Math.min(100, (v.usage.score / maxScore) * 100)).toFixed(1)}%` : "0%";
      return (
        <tr key={p.id} data-project={p.id} onClick={() => onOpenDetail(p)}>
          <td>
            <div className="studio-galaxy-project-cell">
              <i className="studio-galaxy-planet" data-live={live} aria-hidden="true" />
              <span className="studio-galaxy-truncate">{v.name}</span>
              {!!v.warnings?.length && <span className="studio-galaxy-warn" title={v.warnings.join("；")}>⚠</span>}
            </div>
            <div className="studio-galaxy-mono studio-galaxy-dim studio-galaxy-truncate" title={v.dir}>{v.rel || v.dir || ""}</div>
          </td>
          {groupMode === "type" && <td><span className="studio-galaxy-pill">{v.group || t("未分组")}</span></td>}
          <td>{TYPE_LABEL[v.type ?? "unknown"] ?? v.type ?? "—"}</td>
          <td><span className="studio-galaxy-pill" data-state={bucket(v)}>{v.build?.running ? t("编译中") : v.status?.state ?? "—"}</span></td>
          <td className="studio-galaxy-mono">{v.port ?? "—"}</td>
          <td>{v.usage?.count ?? 0}</td>
          <td>
            <div className="studio-galaxy-activity">
              <span className="studio-galaxy-track"><i style={{ width }} /></span>
              <span className="studio-galaxy-mono">{(v.usage?.score ?? 0).toFixed(1)}</span>
            </div>
          </td>
          <td className="studio-galaxy-dim">{ago(v.usage?.lastAt)}</td>
          <td>
            <div className="studio-galaxy-actions" onClick={(e) => e.stopPropagation()}>
              {live
                ? <button className="studio-galaxy-btn studio-galaxy-icon-btn" data-small="true" data-tone="danger" title={t("停止（回收）")} aria-label={t("停止 {name}", { name: v.name })} onClick={() => onRecall(p)}>■</button>
                : <button className="studio-galaxy-btn studio-galaxy-icon-btn" data-small="true" title={t("启动（发射）")} aria-label={t("启动 {name}", { name: v.name })} disabled={!canLaunch(v)} onClick={() => onLaunch(p)}>▶</button>}
              <button className="studio-galaxy-btn studio-galaxy-icon-btn" data-small="true" title={t("日志")} aria-label={t("日志 {name}", { name: v.name })} disabled={!onOpenLogs} onClick={() => onOpenLogs?.(p)}>≡</button>
            </div>
          </td>
        </tr>
      );
    })}
  </>;
}
