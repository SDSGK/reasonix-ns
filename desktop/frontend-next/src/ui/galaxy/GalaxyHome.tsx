import { t } from "../../i18n";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { GalaxyProject } from "./types";
import { GalaxyCanvas, type GalaxyCanvasHandle } from "./GalaxyCanvas";
import { ZOOM_MIN } from "./galaxy-zoom";
import { useProjectAliases } from "../projectAlias";
import { matchGalaxyProject, useThrottledValue } from "./galaxy-search";
import "./galaxy.css";

export interface GalaxyHomeProps {
  projects: GalaxyProject[];
  /** False until the first project API answers; suppresses "no projects". */
  loaded?: boolean;
  onLaunch: (id: string) => void;
  onRecall: (id: string) => void;
  onOpenDetail: (id: string) => void;
  onOpenLogs: (id: string) => void;
  /** A conversation card asked us to focus this star; nonce allows repeat clicks. */
  focusRequest?: { id: string; nonce: number } | null;
  /** Projects whose stop is still in progress; their spin-up is held. */
  holdingStops?: string[];
  theme?: "nebula" | "mint" | "sunset";
  canvasRef?: RefObject<GalaxyCanvasHandle | null>;
}

type FlightKind = "launch" | "recall";

const isOrbit = (p: GalaxyProject) => {
  const s = p.status?.state;
  return s === "running" || s === "starting";
};

const stateLabel = (state: string | undefined) => {
  switch (state) {
    case "running": return "in orbit";
    case "starting": return "launching";
    case "conflict": return "port conflict";
    default: return "at home port";
  }
};

const TYPE_LABEL: Record<string, string> = {
  boot: "Spring Boot", tomcat: "Tomcat", web: "前端", webroot: "WebRoot",
  lib: "公共库", aggregate: "Maven 聚合", unknown: "未识别", workspace: "工作区",
  frontend: "前端", backend: "后端", client: "客户端", uniapp: "uni-app", electron: "Electron",
};
const TYPE_COLOR: Record<string, string> = {
  boot: "boot", tomcat: "tomcat", web: "web", webroot: "webroot", other: "other",
  frontend: "web", backend: "boot", client: "other", uniapp: "web", electron: "other",
};

/** The "host:port" string a person can paste into a browser to reach the
 *  star's dev server, e.g. `localhost:2233`. Prefer the live URL when present
 *  (a port conflict may have moved the service), otherwise the declared port. */
function connectionOf(p: GalaxyProject): string {
  if (p.url) {
    try {
      const u = new URL(p.url);
      const host = u.hostname === "127.0.0.1" || u.hostname === "::1" ? "localhost" : u.hostname;
      if (u.port) return `${host}:${u.port}`;
      if (u.host) return u.host;
    } catch { /* fall through to the declared port */ }
  }
  return p.port && p.port > 0 ? `localhost:${p.port}` : "";
}

/** Copy text to the clipboard with a textarea fallback for non-secure contexts. */
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand("copy"); ta.remove();
  }
}

/** The galaxy home: a star chart with a quick rail, HUD and flight ticker.
 *  Self-contained: all data and callbacks arrive through props. */
export function GalaxyHome(props: GalaxyHomeProps) {
  const { projects, loaded = true, onLaunch, onRecall, onOpenDetail, onOpenLogs, focusRequest, holdingStops = [], theme = "nebula" } = props;
  const localCanvas = useRef<GalaxyCanvasHandle>(null);
  const canvas = props.canvasRef ?? localCanvas;
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(ZOOM_MIN);
  const [flight, setFlight] = useState<{ kind: FlightKind; name: string } | null>(null);
  const [dockOpen, setDockOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const aliases = useProjectAliases();
  const [copiedConn, setCopiedConn] = useState(false);
  const [emptyHintOpen, setEmptyHintOpen] = useState(true);
  useEffect(() => {
    if (projects.length > 0 || !emptyHintOpen) return;
    const timer = setTimeout(() => setEmptyHintOpen(false), 8000);
    return () => clearTimeout(timer);
  }, [projects.length, emptyHintOpen]);
  // A backend stop may take up to 20s. Keep its recall spin alive so the star
  // waits in place instead of unwinding and flying back out mid-shutdown.
  useEffect(() => {
    if (holdingStops.length === 0) return;
    const hold = () => holdingStops.forEach((id) => canvas.current?.holdSpin(id));
    hold();
    const timer = window.setInterval(hold, 800);
    return () => window.clearInterval(timer);
  }, [holdingStops]);

  const home = projects.filter((p) => !isOrbit(p));
  const orbit = projects.filter(isOrbit);
  // No separate "frequent" list: everything is ordered by when it last ran,
  // so the services a person actually reaches for are always at the top.
  // Most recently talked to first, then most recently launched; running
  // projects already have their own "在轨" section, so keep them out here.
  const allServices = useMemo(
    () => projects.filter((p) => !isOrbit(p)).sort((a, b) => {
      const talk = (p: GalaxyProject) => Date.parse(p.usage?.lastAt ?? "") || 0;
      const start = (p: GalaxyProject) => Date.parse(p.status?.since ?? "") || 0;
      return talk(b) - talk(a) || start(b) - start(a) || a.name.localeCompare(b.name);
    }),
    [projects],
  );

  const throttled = useThrottledValue(query, 180);
  const matches = useMemo(
    () => projects.filter((p) => matchGalaxyProject(p, throttled, aliases[p.dir] ?? aliases[p.workspaceRoot ?? ""])),
    [projects, throttled, aliases],
  );
  const highlight = throttled.trim() ? matches.map((p) => p.id) : null;
  // Typing a query focuses the hit: one star outright, two framed together.
  useEffect(() => {
    if (!throttled.trim()) return;
    if (matches.length === 1) canvas.current?.focus(matches[0].id);
    else if (matches.length === 2) canvas.current?.focusMany(matches.map((p) => p.id));
  }, [throttled, matches, canvas]);
  useEffect(() => {
    if (!searchOpen) return;
    searchInput.current?.focus();
  }, [searchOpen]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "/" && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement))
        || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault(); setSearchOpen(true);
      } else if (e.key === "Escape" && searchOpen) {
        setQuery(""); setSearchOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [searchOpen]);

  const chosen = selected ? projects.find((p) => p.id === selected) ?? null : null;
  const active = chosen !== null && isOrbit(chosen);
  // The connection address is the visible proof of a successful launch: show
  // it only once the star is actually running. While starting, stopped or in
  // port conflict, an address would be misleading (the port may not be bound).
  const chosenConn = chosen && chosen.status?.state === "running" ? connectionOf(chosen) : "";
  const copyConnection = async () => {
    if (!chosenConn) return;
    await copyText(chosenConn);
    setCopiedConn(true);
    window.setTimeout(() => setCopiedConn(false), 1600);
  };

  const flyTo = (p: GalaxyProject) => {
    setSelected(p.id);
    canvas.current?.focus(p.id);
  };
  // A conversation jump card asks us to focus one star. Key on nonce so a
  // repeat click on the same project fires again; if the project list has not
  // arrived yet, wait for the next render instead of giving up.
  const flown = useRef(-1);
  useEffect(() => {
    if (!focusRequest || flown.current === focusRequest.nonce) return;
    const target = projects.find((p) => p.id === focusRequest.id)
      ?? projects.find((p) => p.dir === focusRequest.id);
    if (!target) return;
    flown.current = focusRequest.nonce;
    setSelected(target.id);
    canvas.current?.focus(target.id);
  }, [focusRequest, projects]);
  const launch = (p: GalaxyProject) => {
    // Spin up in the home system first; the transfer only starts once the
    // start result arrives and sync promotes the star.
    canvas.current?.beginSpin(p.id, "orbit");
    onLaunch(p.id);
    setFlight({ kind: "launch", name: p.name });
  };
  const recall = (p: GalaxyProject) => {
    canvas.current?.beginSpin(p.id, "home");
    onRecall(p.id);
    setFlight({ kind: "recall", name: p.name });
  };
  const quick = (id: string) => {
    const p = projects.find((item) => item.id === id);
    if (!p) return;
    setSelected(id);
    canvas.current?.focus(id);
    if (isOrbit(p)) recall(p); else launch(p);
  };

  const row = (p: GalaxyProject, idx?: number) => {
    const kind = p.flavor || p.type;
    const label = TYPE_LABEL[kind] ?? TYPE_LABEL[p.type] ?? p.group;
    return (
    <div className={`studio-galaxy-dock-item${p.id === selected ? " on" : ""}`} key={p.id}>
      <button type="button" className="studio-galaxy-dock-row" title={t("选中 {p0}", { p0: (p.name) })} onClick={() => flyTo(p)}>
        {idx !== undefined && idx < 9 && <span className="studio-galaxy-dock-idx">{idx + 1}</span>}
        <i className={`studio-galaxy-dot ${TYPE_COLOR[kind] ?? TYPE_COLOR[p.type] ?? "other"}${isOrbit(p) ? " live" : ""}`} aria-hidden="true" />
        <span className="studio-galaxy-dock-name">{p.name}</span>
        <span className="studio-galaxy-dock-meta">{p.port ? `:${p.port}` : label}</span>
      </button>
      <span className="studio-galaxy-dock-quick">
        <button type="button" title={isOrbit(p) ? t("回收") : t("发射")} onClick={() => quick(p.id)}>{isOrbit(p) ? "■" : "▶"}</button>
      </span>
    </div>
    );
  };

  return (
    <div className={`studio-galaxy${dockOpen ? " dock-open" : ""}`} data-theme-pack={theme}>
      <GalaxyCanvas
        ref={canvas}
        projects={projects}
        selectedId={selected}
        highlightIds={highlight}
        theme={theme}
        onSelect={(id) => {
          setSelected(id);
          if (id) canvas.current?.focus(id); else canvas.current?.unfollow();
        }}
        onOpenDetail={(id) => { setSelected(id); onOpenDetail(id); }}
        onQuick={quick}
        onView={setZoom}
      />
      <div className="studio-galaxy-vignette" aria-hidden="true" />

      {/* Centered wordmark floats above the star field; the top HUD below it
          owns only search and zoom, so the left rail keeps its full width. */}
      <aside className="studio-galaxy-dock" aria-label={t("快捷栏")} onMouseEnter={() => setDockOpen(true)} onMouseLeave={() => setDockOpen(false)}>
        <button type="button" className="studio-galaxy-dock-toggle" title={dockOpen ? t("收起") : t("展开快捷栏")}
          aria-label={dockOpen ? t("收起") : t("展开快捷栏")} onClick={() => setDockOpen((v) => !v)}>
          {dockOpen ? "‹" : "›"}{!dockOpen && orbit.length > 0 && <span className="studio-galaxy-dock-badge">{orbit.length}</span>}
        </button>
        <div className="studio-galaxy-dock-body">
            <div className="studio-galaxy-dock-head">
              <span>{t("快捷栏")}</span>
              <button type="button" title={t("收起")} onClick={() => setDockOpen(false)}>‹</button>
            </div>
            <div className="studio-galaxy-dock-scroll">
              <section className="studio-galaxy-dock-section">
                <div className="studio-galaxy-dock-label"><span>{t("在轨")}</span><span>{orbit.length}</span></div>
                <div className="studio-galaxy-dock-list">
                  {orbit.length === 0 ? <div className="studio-galaxy-dock-empty">{t("没有项目在轨")}</div> : orbit.map((p, i) => row(p, i))}
                </div>
              </section>
              <section className="studio-galaxy-dock-section grow">
                <div className="studio-galaxy-dock-label"><span>{t("全部服务")}</span><span>{allServices.length}</span></div>
                <div className="studio-galaxy-dock-list fill">
                  {allServices.map((p) => row(p))}
                </div>
              </section>
            </div>
            <div className="studio-galaxy-dock-foot">
              <section className="studio-galaxy-legend">
                <div className="studio-galaxy-legend-row">
                  <i className="studio-galaxy-dot boot" /><span>Spring Boot</span>
                  <i className="studio-galaxy-dot tomcat" /><span>Tomcat</span>
                  <i className="studio-galaxy-dot web" /><span>{t("前端")}</span>
                </div>
                <div className="studio-galaxy-legend-row">
                  <i className="studio-galaxy-dot webroot" /><span>{t("传统 Web")}</span>
                  <i className="studio-galaxy-dot other" /><span>{t("其它")}</span>
                </div>
                <div className="studio-galaxy-legend-row studio-galaxy-legend-count">{t("在轨")}{orbit.length}{t("· 停泊")}{home.length}{t("· 冲突")}{projects.filter((p) => p.status?.state === "conflict").length}
                </div>
              </section>
            </div>
        </div>
      </aside>

      <header className="studio-galaxy-hud studio-galaxy-hud-top">
        <div className="studio-galaxy-search" data-open={searchOpen ? "" : undefined}
          onMouseEnter={() => setSearchOpen(true)} onMouseLeave={() => { if (!query.trim()) setSearchOpen(false); }}>
          <button type="button" className="studio-galaxy-search-toggle" aria-label={t("搜索恒星…")}
            title={t("搜索恒星…")} onClick={() => setSearchOpen((v) => !v)}>{searchOpen ? "⌃" : "⌄"}</button>
          <div className="studio-galaxy-search-body">
            <input
              ref={searchInput}
              type="search"
              data-testid="galaxy-search"
              aria-label="Search stars"
              placeholder={t("搜索恒星…")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches.length) flyTo(matches[0]);
                if (e.key === "Escape") { setQuery(""); setSearchOpen(false); }
              }}
            />
            {query.trim() && (
              <span className="studio-galaxy-search-count" data-testid="galaxy-search-count">
                {matches.length} / {projects.length}
              </span>
            )}
          </div>
        </div>

        <div className="studio-galaxy-actions">
          <button type="button" data-testid="galaxy-zoom-in" aria-label="Zoom in" onClick={() => canvas.current?.zoomBy(1.25)}>+</button>
          <button type="button" data-testid="galaxy-zoom-out" aria-label="Zoom out" onClick={() => canvas.current?.zoomBy(0.8)}>−</button>
          <button type="button" data-testid="galaxy-zoom-reset" aria-label="Reset view" onClick={() => canvas.current?.resetView()}>
            {Math.round(zoom * 100)}%
          </button>
        </div>
      </header>

      {chosen && (
        <aside className="studio-galaxy-detail" data-testid="galaxy-selection">
          <div className="studio-galaxy-detail-name">{chosen.name}</div>
          <div className="studio-galaxy-detail-meta">
            {stateLabel(chosen.status?.state)} · {chosen.group}
            {chosenConn && (
              <>
                {" · "}
                <button type="button" className="studio-galaxy-conn" data-action="galaxy.connect"
                  data-testid="galaxy-connect" title={t("点击复制连接地址")} onClick={() => void copyConnection()}>
                  {copiedConn ? t("已复制") : chosenConn}
                </button>
              </>
            )}
            {t("· 使用")}{chosen.usage?.count ?? 0}{t("次")}</div>
          <div className="studio-galaxy-detail-buttons">
            {active ? (
              <button type="button" data-testid="galaxy-recall" onClick={() => recall(chosen)}>{t("回收")}</button>
            ) : (
              <button type="button" data-testid="galaxy-launch" onClick={() => launch(chosen)}>{t("发射")}</button>
            )}
            <button type="button" data-testid="galaxy-detail" onClick={() => onOpenDetail(chosen.id)}>{t("档案")}</button>
            <button type="button" data-testid="galaxy-logs" onClick={() => onOpenLogs(chosen.id)}>{t("日志")}</button>
            <button type="button" data-testid="galaxy-clear" onClick={() => { setSelected(null); canvas.current?.unfollow(); }} aria-label="Clear selection">×</button>
          </div>
        </aside>
      )}

      {query.trim() && matches.length === 0 && (
        <div className="studio-galaxy-empty" data-testid="galaxy-empty" role="status">{t("没有匹配的恒星")}</div>
      )}
      {loaded && projects.length === 0 && emptyHintOpen && (
        <div className="studio-galaxy-empty" data-testid="galaxy-no-projects" role="status">
          <span>{t("星图里还没有项目")}</span>
          <button type="button" className="studio-galaxy-empty-close" aria-label={t("common.close")} onClick={() => setEmptyHintOpen(false)}>×</button>
        </div>
      )}

      <footer className="studio-galaxy-hud studio-galaxy-hud-bottom">
        {flight ? (
          <button type="button" className="studio-galaxy-flight" data-testid="galaxy-flight" onClick={() => onOpenLogs("")}>
            {flight.kind === "launch" ? t("发射") : t("回收")} · {flight.name}
          </button>
        ) : (
          <span className="studio-galaxy-hint">
            {t("单击选中 · 双击档案 · 右键发射 / 回收 · 滚轮缩放 · 拖拽平移")}
          </span>
        )}
      </footer>
    </div>
  );
}

export default GalaxyHome;
