import { useContext, useSyncExternalStore } from "react";
import { t } from "../i18n";
import type { Adder } from "./addws";
import { StudioIcon } from "./StudioIcon";
import { RailFilterContext } from "./railfilter";

/** The rail's second-level navigation. PaneView (flow/analysis/browser) is a
 *  different question — which surface a pane shows — and stays untouched. */
export type SidebarView = "projects" | "recent" | "files";

// The sidebar and the workbench are siblings under App/Pane, both outside this
// task's write domain. A small external store here lets the rail say "a file
// tree is open" and "open this file" without threading new props through them.
type Snapshot = { opened: number; request: { path: string } | null };
const opened = new Set<string>();
let request: { path: string } | null = null;
let snapshot: Snapshot = { opened: 0, request: null };
const listeners = new Set<() => void>();
function publish() {
  snapshot = { opened: opened.size, request };
  listeners.forEach((fn) => fn());
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => void listeners.delete(fn); };
export function useSidebarFileTreeActive() {
  return useSyncExternalStore(subscribe, () => snapshot.opened > 0, () => false);
}
export const takeWorkbenchFileRequest = () => sidebarFileTree.takeRequest();
export function useWorkbenchFileRequest() {
  return [useSyncExternalStore(subscribe, () => snapshot.request, () => null), takeWorkbenchFileRequest] as const;
}
export const sidebarFileTree = {
  open: (key: string) => { if (!opened.has(key)) { opened.add(key); publish(); } },
  close: (key: string) => { if (opened.delete(key)) publish(); },
  requestFile: (path: string) => { request = { path }; publish(); },
  takeRequest: () => { const held = request; if (held) { request = null; publish(); } return held; },
};
/** Test-only: two interaction guards mount the rail in the same document. */
export function resetSidebarFileTree() {
  opened.clear(); request = null; publish();
}

export function ProjectsHeader({ adder, view = "projects", onView, onToggleAll, allFolded, canFold, searching }: { adder: Adder; view?: SidebarView; onView?: (view: SidebarView) => void; onToggleAll?: () => void; allFolded?: boolean; canFold?: boolean; searching?: boolean }) {
  const filter = useContext(RailFilterContext);
  const files = view === "files";
  // The accessible name stays the control's identity ("collapse all projects"),
  // even while searching; only the tooltip explains the search-time behaviour.
  const foldLabel = files
    ? t(allFolded ? "session.expand_file_trees" : "session.collapse_file_trees")
    : t(allFolded ? "session.expand_all_projects" : "session.collapse_all_projects");
  const foldTitle = files || !searching ? foldLabel
    : t("session.projects_expand_automatically_while_searching");
  const addTitle = t(files ? "session.add_a_file" : "session.open_project");
  return (
    <div className="projects-header">
      <div className="projects-tabs">
        <div className="vtabs" role="group" aria-label={t("session.session_view")}>
          <button type="button" className="vtab" data-action="session.view" data-value="projects" aria-pressed={view === "projects"} onClick={() => onView?.("projects")}>{t("common.project")}</button>
          <button type="button" className="vtab" data-action="session.view" data-value="recent" aria-pressed={view === "recent"} title={t("session.recent_sessions")} aria-label={t("session.recent_sessions")} onClick={() => onView?.("recent")}>{t("session.recent")}</button>
          <button type="button" className="vtab" data-action="session.view" data-value="files" aria-pressed={files} title={t("session.file_tree")} aria-label={t("common.files")} onClick={() => onView?.("files")}>{t("common.files")}</button>
        </div>
        <span className="projects-spacer" />
        {view !== "recent" && onToggleAll && (
          <button className="projects-add projects-fold" data-action="workspace.fold-all" disabled={!canFold || searching && !files} aria-expanded={!allFolded}
            title={foldTitle} aria-label={foldLabel} onClick={onToggleAll}>
            <StudioIcon name={allFolded ? "expandAll" : "collapseAll"} />
          </button>
        )}
        {view === "projects" && filter}
        <button className="projects-add" data-busy={adder.busy ? "" : undefined} disabled={adder.busy}
          title={addTitle} aria-label={addTitle} data-action="workspace.add" onClick={() => adder.add()}>
          <StudioIcon name="plus" />
        </button>
      </div>
    </div>
  );
}
