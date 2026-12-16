import type { CSSProperties } from "react";
import { createRoot, type Root } from "react-dom/client";
import { t } from "../i18n";
import type { TreeWorkspace } from "../port/hub";
import { StudioIcon } from "./StudioIcon";
import {
  clearWikiSummary, useWikiSummary, wikiSummaryRun, writeWikiSummary,
  type WikiSummaryHub, type WikiSummaryPhase,
} from "./projectWikiSummary";

// The window one wiki generation opens. It is drawn on a root of its own
// because the menu that starts it closes on the click, and the person has to be
// able to watch the narrative being written and wait for it.

const PHASE_KEYS: Record<WikiSummaryPhase, string> = {
  scanning: "session.wiki_summary_scanning",
  writing: "session.wiki_summary_writing",
  saving: "session.wiki_summary_saving",
  done: "session.wiki_summary_done",
  failed: "session.wiki_summary_failed",
};

const WINDOW_STYLE: CSSProperties = {
  position: "fixed", right: 24, bottom: 24, zIndex: 60, width: 420, maxWidth: "calc(100vw - 48px)",
  maxHeight: "60vh", overflow: "auto", padding: 14, borderRadius: 10,
  background: "var(--surface, #1c1f24)", color: "var(--text, #e8eaed)",
  boxShadow: "0 10px 30px rgba(0,0,0,.35)", border: "1px solid rgba(255,255,255,.12)",
};

const TEXT_STYLE: CSSProperties = { margin: "8px 0 0", whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.5 };

export function ProjectWikiSummaryPanel({ onClose }: { onClose: () => void }) {
  const run = useWikiSummary();
  if (!run) return null;
  const facts = run.facts;
  return (
    <div
      role="dialog"
      aria-label={t("session.wiki_summary_title")}
      data-action="workspace.wiki.summary"
      data-target={run.root}
      data-phase={run.phase}
      style={WINDOW_STYLE}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <b style={{ flex: 1 }}>{t("session.wiki_summary_title")}</b>
        <small style={{ opacity: 0.7 }}>{run.name}</small>
        <button type="button" onClick={onClose} aria-label={t("session.wiki_summary_close")} title={t("session.wiki_summary_close")}>
          <StudioIcon name="close" />
        </button>
      </div>
      <p style={{ margin: "8px 0 0", opacity: 0.8 }}>{t(PHASE_KEYS[run.phase])}</p>
      {run.stage ? (
        <p style={{ margin: "4px 0 0", opacity: 0.7, fontSize: 12 }} data-action="workspace.wiki.summary.stage">
          {run.stage === "thinking"
            ? t("session.wiki_summary_thinking")
            : t("session.wiki_summary_using", { tool: run.stage })}
        </p>
      ) : null}
      {facts ? (
        <p style={{ margin: "4px 0 0", opacity: 0.7, fontSize: 12 }}>
          {t("session.wiki_summary_scanned", {
            languages: (facts.languages ?? []).join(" / ") || "—",
            dependencies: facts.dependencies ?? 0,
          })}
        </p>
      ) : null}
      {run.text ? <p style={TEXT_STYLE} data-action="workspace.wiki.summary.text">{run.text}</p> : null}
      {run.error ? <p className="why" style={{ margin: "8px 0 0" }}>{run.error}</p> : null}
    </div>
  );
}

let host: HTMLElement | null = null;
let root: Root | null = null;

/** Opens the window, unless one is already open: one narrative at a time. */
export function openWikiSummaryWindow(): void {
  if (root) return;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(<ProjectWikiSummaryPanel onClose={closeWikiSummaryWindow} />);
}

/** Closes the window and ends the run it was showing. */
export function closeWikiSummaryWindow(): void {
  root?.unmount();
  root = null;
  host?.remove();
  host = null;
  clearWikiSummary();
}

/** The generation path used by both the project-menu entry and the workbench
 *  wiki page: open the window first so the person can watch the narrative,
 *  then write it. A wiki that was saved closes its window on its own; a run
 *  that failed keeps the window so the reason stays readable on screen. */
export function generateWikiInWindow(hub: WikiSummaryHub, ws: TreeWorkspace): Promise<void> {
  openWikiSummaryWindow();
  return writeWikiSummary(hub, ws).then(() => {
    if (wikiSummaryRun()?.phase === "done") closeWikiSummaryWindow();
  });
}
