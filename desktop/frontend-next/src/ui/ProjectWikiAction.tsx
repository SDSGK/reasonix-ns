import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import type { HubPort, TreeWorkspace } from "../port/hub";
import { StudioIcon } from "./StudioIcon";
import { generateWikiInSession } from "./wikiSession";
import { beginWikiGeneration, endWikiGeneration, requestWikiFocus, watchWikiResult } from "./wikiGenerate";

// The project's wiki: what it is made of, written once so a new session starts
// from that map instead of scanning the tree again. The menu offers the write
// whether the project has one or not — a project that changed needs a new one.
//
// The two port calls are asked for, not assumed: the menu is also drawn against
// a hub that carries only what the window in hand can do (see WorkspaceReveal),
// and an entry that cannot be served is one the reader should not be offered.
//
// The calls are made on the hub itself, never detached from it: the port
// implementations reach for their own transport (this.get, this.post), so a
// method taken out of the object arrives with nothing to reach for and throws
// before it can return a promise.
//
// The write is two steps. The scan answers at once and the menu closes; the
// narrative a model writes lands beside it in a window of its own, so the
// person can watch it being written and wait for it.
export function ProjectWikiAction({ ws, hub, dismiss, onError }: {
  ws: TreeWorkspace;
  hub: Partial<Pick<HubPort, "workspaceWiki" | "generateWorkspaceWiki" | "saveWorkspaceWikiSummary" | "runtimes" | "portFor" | "open">>;
  dismiss: () => void;
  onError: (e: unknown) => void;
}) {
  const [exists, setExists] = useState(false);
  const [busy, setBusy] = useState(false);
  const baseline = useRef("");
  const canRead = hub.workspaceWiki;
  const canWrite = hub.generateWorkspaceWiki;

  useEffect(() => {
    if (!canRead) return;
    let alive = true;
    // A port that throws synchronously is a failure too, so it is caught here
    // rather than left to escape the effect and take the tree down with it.
    void Promise.resolve()
      .then(() => hub.workspaceWiki!(ws.root))
      .then((w) => {
        if (!alive) return;
        setExists(w.exists);
        baseline.current = (w.summary ?? w.doc ?? "").trim();
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [canRead, ws.root]);

  if (!canRead || !canWrite) return null;

  // Generation is a normal conversation: open a fresh session on this project
  // and start it with the wiki prompt. No floating window.
  const start = () => {
    if (!hub.open || !hub.portFor) return;
    setBusy(true);
    dismiss();
    // The busy flag and the refresh signal are shared with the workbench wiki
    // pages: starting here must mark the project busy and, once the file is
    // written, make every page re-read. The menu's own exists flag stays false
    // — submitting the prompt is not the same as the wiki being written.
    beginWikiGeneration(ws.root);
    void generateWikiInSession(hub as Parameters<typeof generateWikiInSession>[0], ws, (pane) => requestWikiFocus(pane.id))
      .then(() => {
        if (!hub.workspaceWiki) return;
        watchWikiResult(ws.root, baseline.current, () => hub.workspaceWiki!(ws.root), (w) => (w.summary ?? w.doc ?? "").trim());
      })
      .catch((e) => { endWikiGeneration(ws.root); onError(e); })
      .finally(() => setBusy(false));
  };

  return (
    <div className="session-pop-group">
      <button
        role="menuitem"
        data-action="workspace.wiki"
        data-target={ws.root}
        data-busy={busy ? "" : undefined}
        disabled={busy || ws.missing}
        onClick={start}
      >
        <StudioIcon name={exists ? "refresh" : "book"} />
        <span>{exists ? t("session.update_project_wiki") : t("session.generate_project_wiki")}</span>
      </button>
    </div>
  );
}
