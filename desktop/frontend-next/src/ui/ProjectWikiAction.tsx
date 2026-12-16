import { useEffect, useState } from "react";
import { t } from "../i18n";
import type { HubPort, TreeWorkspace } from "../port/hub";
import { StudioIcon } from "./StudioIcon";
import { closeWikiSummaryWindow, generateWikiInWindow, openWikiSummaryWindow } from "./ProjectWikiSummaryPanel";
import { canWriteWikiSummary, useWikiSummary } from "./projectWikiSummary";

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
  hub: Partial<Pick<HubPort, "workspaceWiki" | "generateWorkspaceWiki" | "saveWorkspaceWikiSummary" | "runtimes" | "portFor">>;
  dismiss: () => void;
  onError: (e: unknown) => void;
}) {
  const [exists, setExists] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = useWikiSummary();
  const canRead = hub.workspaceWiki;
  const canWrite = hub.generateWorkspaceWiki;
  const canNarrate = canWriteWikiSummary(hub);

  useEffect(() => {
    if (!canRead) return;
    let alive = true;
    // A port that throws synchronously is a failure too, so it is caught here
    // rather than left to escape the effect and take the tree down with it.
    void Promise.resolve()
      .then(() => hub.workspaceWiki!(ws.root))
      .then((w) => { if (alive) setExists(w.exists); })
      .catch(() => {});
    return () => { alive = false; };
  }, [canRead, ws.root]);

  // A run that reached the scan leaves a wiki behind whatever became of the
  // narrative, so the entry says "regenerate" from then on.
  useEffect(() => {
    if (run?.root === ws.root && run.facts) setExists(true);
  }, [run, ws.root]);

  if (!canRead || !canWrite) return null;

  // Both paths open the same window: the work is watched where the person can
  // see it, whether or not this hub can also have a model write the narrative.
  const start = () => {
    setBusy(true);
    dismiss();
    if (canNarrate) {
      void generateWikiInWindow(hub, ws).finally(() => setBusy(false));
      return;
    }
    openWikiSummaryWindow();
    void Promise.resolve()
      .then(() => hub.generateWorkspaceWiki!(ws.root))
      .then((w) => setExists(w.exists))
      .catch(onError)
      .finally(() => { closeWikiSummaryWindow(); setBusy(false); });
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
