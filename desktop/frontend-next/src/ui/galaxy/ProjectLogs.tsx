import { t } from "../../i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GalaxyProject } from "./types";
import "./galaxy-pages.css";

export interface GalaxyLogSource {
  id: string;
  label: string;
  path?: string;
  managed?: boolean;
}
export interface GalaxyLogLine {
  /** 1-based line number as assigned by the console tail. */
  no?: number;
  text: string;
}
export interface ProjectLogsProps {
  project: GalaxyProject;
  sources: GalaxyLogSource[];
  lines?: GalaxyLogLine[];
  /** Explains why the tail is empty (external start, empty file, or read error). */
  notice?: string;
  /** E wires this to the console port's live tail; absent means a static view. */
  onSelectSource?: (source: GalaxyLogSource) => void;
  onDownload?: (source: GalaxyLogSource) => void;
  onClear?: (source: GalaxyLogSource) => void;
  onBack?: () => void;
}

type Level = "error" | "warn" | "info" | "other";
type LevelFilter = "all" | Level;
const LEVELS: { id: LevelFilter; label: string }[] = [
  { id: "all", label: "全部" }, { id: "error", label: "ERROR" },
  { id: "warn", label: "WARN" }, { id: "info", label: "INFO" },
];

function levelOf(text: string): Level {
  // Named constants: a log-level judgement must not read like it compares a
  // sentence on screen. Chinese log sources still use these words.
  const ZH_ERROR = "错误", ZH_WARN = "警告", ZH_INFO = "信息";
  if (/\bERROR\b/.test(text) || text.includes(ZH_ERROR)) return "error";
  if (/\bWARN(?:ING)?\b/.test(text) || text.includes(ZH_WARN)) return "warn";
  if (/\bINFO\b/.test(text) || text.includes(ZH_INFO)) return "info";
  return "other";
}
const nameOf = (p: GalaxyProject): string => (p as unknown as { name?: string }).name ?? (p as unknown as { id?: string }).id ?? "";

/** Escape first, then wrap the (escaped) needle, so a log line can never
 *  inject markup even when it contains raw HTML from a framework stack trace. */
function highlight(text: string, needle: string) {
  const escaped = text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] as string));
  if (!needle) return escaped;
  const query = needle.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] as string));
  const parts = escaped.split(new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig"));
  return parts.map((part) => part.toLowerCase() === query.toLowerCase() ? `<mark>${part}</mark>` : part).join("");
}

export function ProjectLogs({ project, sources, lines = [], notice, onSelectSource, onDownload, onClear, onBack }: ProjectLogsProps) {
  const [sourceId, setSourceId] = useState(sources[0]?.id ?? "");
  const [level, setLevel] = useState<LevelFilter>("all");
  const [search, setSearch] = useState("");
  const [paused, setPaused] = useState(false);
  const [wrap, setWrap] = useState(true);
  const viewRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!sources.some((s) => s.id === sourceId)) setSourceId(sources[0]?.id ?? "");
  }, [sources, sourceId]);

  const source = sources.find((s) => s.id === sourceId);
  useEffect(() => {
    if (source) onSelectSource?.(source);
    // Source changes are the only reason to re-subscribe; the callback itself
    // is owned by E and may be a fresh closure each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.id]);

  const counts = useMemo(() => {
    const out = { total: 0, error: 0, warn: 0, info: 0, other: 0 };
    for (const line of lines) { out.total++; out[levelOf(line.text)]++; }
    return out;
  }, [lines]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lines.filter((line) => (level === "all" || levelOf(line.text) === level) && (!q || line.text.toLowerCase().includes(q)));
  }, [lines, level, search]);

  useEffect(() => {
    if (!paused && viewRef.current) viewRef.current.scrollTop = viewRef.current.scrollHeight;
  }, [shown.length, paused]);

  return (
    <section className="studio-galaxy-page" data-page="project-logs" aria-label={t("项目日志")}>
      <header className="studio-galaxy-head">
        <div>
          <div className="studio-galaxy-eyebrow">{t("LOGS · 项目日志")}</div>
          <h1 className="studio-galaxy-title">{nameOf(project)}{t("· 日志")}</h1>
          <p className="studio-galaxy-sub">{t("控制台 / 编译 / 应用日志，一处查看。")}</p>
        </div>
        {onBack && <button className="studio-galaxy-btn" data-tone="ghost" onClick={onBack}>{t("← 返回档案")}</button>}
      </header>

      <section className="studio-galaxy-panel studio-galaxy-logs-main" aria-label={t("日志查看器")}>
        <div className="studio-galaxy-log-tools">
          <select className="studio-galaxy-select" aria-label={t("日志源")} value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
            {sources.length === 0 && <option value="">{t("没有可用日志源")}</option>}
            {sources.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <label className="studio-galaxy-search">
            <input className="studio-galaxy-input" type="search" value={search} placeholder={t("搜索日志…")} aria-label={t("搜索日志")}
              onChange={(e) => setSearch(e.target.value)} />
          </label>
          <div className="studio-galaxy-row" role="group" aria-label={t("等级过滤")}>
            {LEVELS.map((l) => <button key={l.id} className="studio-galaxy-chip" aria-pressed={level === l.id} onClick={() => setLevel(l.id)}>{l.label}</button>)}
          </div>
        </div>
        <div className="studio-galaxy-row">
          <button className="studio-galaxy-btn" data-small="true" aria-pressed={paused} onClick={() => setPaused((p) => !p)}>
            {paused ? t("▶ 继续跟随") : t("⏸ 暂停跟随")}
          </button>
          <button className="studio-galaxy-btn" data-small="true" aria-pressed={wrap} onClick={() => setWrap((w) => !w)}>{wrap ? t("自动换行") : t("不换行")}</button>
          <button className="studio-galaxy-btn" data-small="true" disabled={!source || !onDownload} onClick={() => source && onDownload?.(source)}>{t("↓ 下载")}</button>
          <button className="studio-galaxy-btn" data-small="true" data-tone="danger" disabled={!source || !onClear} onClick={() => source && onClear?.(source)}>{t("清空")}</button>
          <span className="studio-galaxy-spacer" />
          <div className="studio-galaxy-log-counts" aria-live="polite">
            <span>{counts.total}{t("行")}</span><span className="studio-galaxy-bad">E {counts.error}</span>
            <span className="studio-galaxy-warn">W {counts.warn}</span><span>I {counts.info}</span>
          </div>
        </div>
        <div className="studio-galaxy-log-view" ref={viewRef} role="log" aria-live="off" data-wrap={wrap}>
          {shown.length === 0 ? (
            <div className="studio-galaxy-empty" data-empty-reason={notice ? "notice" : counts.total === 0 ? "no-lines" : "filtered"}>
              <strong>{counts.total === 0 ? (notice ? t("session.galaxy_log_no_content") : t("还没有日志")) : t("没有匹配的日志")}</strong>
              <span>{notice ?? (source ? source.path ?? t("等待日志输出…") : t("请选择一个日志源"))}</span>
              {notice && source?.path && <span className="studio-galaxy-mono">{source.path}</span>}
            </div>
          ) : shown.map((line, i) => {
            const lv = levelOf(line.text);
            return (
              <div key={`${line.no ?? i}-${i}`} className="studio-galaxy-log-line" data-wrap={wrap}>
                <span className="studio-galaxy-log-no">{line.no ?? i + 1}</span>
                <span className="studio-galaxy-log-text" data-level={lv}
                  dangerouslySetInnerHTML={{ __html: highlight(line.text, search.trim()) }} />
              </div>
            );
          })}
        </div>
      </section>
    </section>
  );
}
