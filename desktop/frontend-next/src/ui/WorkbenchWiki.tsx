import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { t } from "../i18n";
import { HttpError } from "../port/http_error";
import type { HubPort, TreeWorkspace, WikiDiagram, WorkspaceWiki } from "../port/hub";
import { generateWikiInSession } from "./wikiSession";
import { beginWikiGeneration, endWikiGeneration, requestWikiFocus, watchWikiFocus, wikiGeneration, watchWikiResult } from "./wikiGenerate";
import { StudioIcon } from "./StudioIcon";
import { WorkbenchState } from "./WorkbenchState";

// A project's wiki, drawn for a reader rather than for a model. The same file
// the model reads is shown here as prose in the interface's own language, so
// the workbench has to read it through the hub rather than keep a copy of it.
//
// Generation happens in a separate conversation, and each pane keeps its own
// workbench — and therefore its own copy of this page. The busy state and the
// "file was written" signal live in a module store (wikiGenerate) instead of
// component state, so every page for a project shows the busy state and
// re-reads when generation ends, whichever pane started it and whichever pane
// is in front.

export type WorkbenchWikiHub = Partial<Pick<HubPort,
  "workspaceWiki" | "generateWorkspaceWiki" | "saveWorkspaceWikiSummary" | "runtimes" | "portFor" | "open">>;

const PANE: CSSProperties = { padding: 16, overflow: "auto", height: "100%", boxSizing: "border-box" };
const HEAD: CSSProperties = { display: "flex", alignItems: "center", gap: 8, marginBottom: 12 };
const PROSE: CSSProperties = { whiteSpace: "pre-wrap", lineHeight: 1.6, fontSize: 14, margin: "12px 0 0" };
const META: CSSProperties = { opacity: 0.7, fontSize: 12, margin: 0 };
const SUBHEAD: CSSProperties = { fontSize: 14, margin: "20px 0 8px" };
const DIAGRAM: CSSProperties = { margin: "8px 0", padding: "8px 10px", border: "1px solid var(--line, #ddd)", borderRadius: 6 };
const SOURCE: CSSProperties = { whiteSpace: "pre-wrap", fontSize: 12, margin: "8px 0 0", overflowX: "auto" };

/** The prose a person reads: the narrative, or the scan's own short summary. */
function wikiText(wiki: Pick<WorkspaceWiki, "doc" | "summary">): string {
  return (wiki.summary ?? wiki.doc ?? "").trim();
}

/** The kind label is structural, so it follows the interface language; the
 *  title was written by the model in that same language. */
function diagramLabel(kind: string): string {
  if (kind === "architecture") return t("session.wiki_diagram_architecture");
  if (kind === "flow") return t("session.wiki_diagram_flow");
  if (kind === "sequence") return t("session.wiki_diagram_sequence");
  return kind;
}

/** A reader can open each diagram's source without a rendering library. No
 *  data-action is added: reading a wiki changes no project file. */
function DiagramList({ diagrams }: { diagrams: WikiDiagram[] }) {
  return (
    <section data-surface="wiki-diagrams">
      <h3 style={SUBHEAD}>{t("session.wiki_diagrams")}</h3>
      {diagrams.map((d, i) => (
        <details key={`${d.kind}-${i}`} data-surface="wiki-diagram" data-kind={d.kind} style={DIAGRAM}>
          <summary>{diagramLabel(d.kind)}{d.title ? " · " + d.title : ""}</summary>
          <pre style={SOURCE}>{d.mermaid}</pre>
        </details>
      ))}
    </section>
  );
}

/** The readable part of a read failure, for a next step the reader can take. */
function reasonOf(e: unknown): string {
  if (e instanceof HttpError) return e.reason?.code || e.message || "";
  return e instanceof Error ? e.message : "";
}

export function WorkbenchWiki({ hub, root, onError = () => {} }: { hub?: WorkbenchWikiHub; root: string; onError?: (e: unknown) => void }) {
  // The port's workspaceWiki reaches for its own transport (this.get). Calling
  // it detached loses `this` and throws before a promise is ever returned, so
  // it is always invoked on the hub itself.
  const canRead = !!hub?.workspaceWiki;
  const [wiki, setWiki] = useState<WorkspaceWiki | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [errorText, setErrorText] = useState("");
  const [localRevision, setLocalRevision] = useState(0);
  // The busy state and the refresh signal are shared by every wiki page for
  // this project, so a generation seen from one pane is reflected in another.
  const generation = useSyncExternalStore(watchWikiFocus, () => wikiGeneration(root));
  const busy = generation.active;

  useEffect(() => {
    if (!canRead || !hub || !root) { setLoading(false); return; }
    let alive = true;
    setLoading(true);
    setFailed(false);
    setErrorText("");
    void Promise.resolve()
      .then(() => hub.workspaceWiki!(root))
      .then((w) => {
        if (!alive) return;
        setWiki(w);
        // Self-heal: if a generation is marked busy but the file already has
        // content, the work is done. The watch that started it may have lost
        // its hub when that pane was closed — any page reading the finished
        // file must be able to end the busy state, or it sticks forever.
        if (wikiGeneration(root).active && (w.exists || !!w.diagrams?.length) && wikiText(w)) {
          endWikiGeneration(root);
        }
      })
      // A missing wiki is a normal empty state, not a read failure: the kernel
      // returns exists:false for a project with no wiki. Only a real error —
      // a refused root, a broken transport — earns the failure card.
      .catch((e) => { if (alive) { setFailed(true); setErrorText(reasonOf(e)); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [canRead, hub, root, generation.revision, localRevision]);

  const retry = () => setLocalRevision((n) => n + 1);

  const canWrite = !!hub && !!hub.open && !!hub.portFor && !!root;
  const generate = () => {
    if (!hub || !canWrite || !root) return;
    const name = root.split(/[\\/]/).filter(Boolean).at(-1) || root;
    const baseline = wiki ? wikiText(wiki) : "";
    // Mark busy on every page for this project, show the new session, and let
    // the module-level watch detect the file so every page re-reads on done.
    beginWikiGeneration(root);
    void generateWikiInSession(
      hub as Parameters<typeof generateWikiInSession>[0],
      { root, name } as TreeWorkspace,
      (pane) => requestWikiFocus(pane.id),
    ).then(() => {
      watchWikiResult(
        root,
        baseline,
        () => hub.workspaceWiki!(root),
        wikiText,
      );
    }).catch((e) => { endWikiGeneration(root); onError(e); });
  };

  const body = () => {
    if (!root) return <WorkbenchState icon="book" title={t("session.wiki_no_project")} />;
    if (busy) return <WorkbenchState icon="loading" title={t("session.wiki_generating")} detail={t("session.wiki_generating_hint")} />;
    if (loading) return <WorkbenchState icon="loading" title={t("session.wiki_loading")} />;
    if (failed) return (
      <WorkbenchState icon="warning" title={t("session.wiki_failed_to_load")} detail={errorText || undefined} alert>
        <button type="button" className="workbench-wiki-action" data-action="workspace.wiki.retry" onClick={retry}>
          <StudioIcon name="refresh" />
          <span>{t("session.wiki_read_again")}</span>
        </button>
      </WorkbenchState>
    );
    const text = wiki ? wikiText(wiki) : "";
    if (wiki?.exists && (text || !!wiki.diagrams?.length)) {
      return (
        <>
          {wiki.generatedAt && <p style={META}>{t("session.wiki_generated_at", { at: wiki.generatedAt })}</p>}
          {text && <p style={PROSE} data-surface="wiki-text">{text}</p>}
          {!!wiki.diagrams?.length && <DiagramList diagrams={wiki.diagrams} />}
        </>
      );
    }
    if (wiki?.exists) return <WorkbenchState icon="book" title={t("session.wiki_no_summary")} />;
    return (
      <WorkbenchState icon="book" title={t("session.wiki_not_generated")} detail={t("session.wiki_not_generated_hint")}>
        {canWrite && (
          <button type="button" className="workbench-wiki-action" data-action="workspace.wiki.open" data-target={root} onClick={generate}>
            <StudioIcon name="book" />
            <span>{t("session.generate_project_wiki")}</span>
          </button>
        )}
      </WorkbenchState>
    );
  };

  return (
    <div className="workbench-wiki" data-surface="wiki-view" data-target={root} style={PANE}>
      <div style={HEAD}>
        <b style={{ flex: 1 }}>{t("workbench.project_wiki")}</b>
        {canWrite && !loading && (
          <button type="button" className="workbench-wiki-action" data-action="workspace.wiki.open" data-target={root} disabled={busy} onClick={generate}>
            <StudioIcon name={busy ? "loading" : wiki?.exists ? "refresh" : "book"} />
            <span>{t(busy ? "session.wiki_generating" : wiki?.exists ? "session.update_project_wiki" : "session.generate_project_wiki")}</span>
          </button>
        )}
      </div>
      {body()}
    </div>
  );
}
