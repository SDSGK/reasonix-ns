import { useMemo, useState, type MouseEvent } from "react";
import { t } from "../i18n";
import type { WorkspaceChange } from "../port/port";
import { workspaceDrag } from "./filedrag";
import { fileKind } from "./fileKind";
import { StudioIcon } from "./StudioIcon";
import { gitStatusIcon } from "./gitStatusIcon";
import type { TreeRow } from "./workbench_tree";

/** Granted folders are keyed as .granted-file/<encoded folder>/<rel>. Show the
 *  folder's real name at the top level so the tree reads as two roots. */
function displayName(row: TreeRow): string {
  const parts = row.path.split("/");
  if (parts[0] !== ".granted-file") return row.name;
  if (parts.length === 2) {
    try { return decodeURIComponent(parts[1]).replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || parts[1]; }
    catch { return parts[1]; }
  }
  return row.name;
}

/** The workspace's files as a tree, each changed one marked with its git status. */
export function WorkbenchFileTree({ rows, collapsed, workspaceRoot, changes, current, onFolder, onFile, onMenu, onNewFile }: {
  rows: TreeRow[];
  collapsed: Set<string>;
  workspaceRoot?: string;
  changes: WorkspaceChange[];
  current: string;
  onFolder: (path: string) => void;
  onFile: (path: string) => void;
  onMenu: (e: MouseEvent<HTMLElement>, path: string, folder: boolean) => void;
  onNewFile?: (at: { x: number; y: number }) => void;
}) {
  const status = useMemo(() => new Map(changes.map((c) => [c.path, c.status])), [changes]);
  const [folded, setFolded] = useState(false);
  return (
    <>
    <div className="workbench-explorer-head workbench-files-head">
      <button type="button" className="workbench-section-fold" data-action="workbench.section-fold" data-target="files" aria-expanded={!folded}
        aria-label={t(folded ? "workbench.expand_section" : "workbench.collapse_section", { name: t("common.files") })} onClick={() => setFolded(!folded)}>
        <StudioIcon name={folded ? "chevron" : "down"} />
      </button>
      <span>{t("common.files")}</span>
      {onNewFile && (
        <button type="button" className="workbench-files-new" data-action="fileop.touch" data-target=""
          aria-label={t("workbench.fileop.new_file")} title={t("workbench.fileop.new_file")}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onNewFile?.({ x: r.left, y: r.bottom }); }}>
          <StudioIcon name="plus" />
        </button>
      )}
    </div>
    <div className="workbench-filelist" hidden={folded}>
      {rows.map((row) =>
        row.kind === "folder" ? (
          <button
            className="workbench-tree-row"
            data-action-click="workbench.folder"
            {...workspaceDrag(workspaceRoot, row.path)}
            data-target={row.path}
            key={`d:${row.path}`}
            style={{ paddingInlineStart: 8 + row.depth * 14 }}
            aria-expanded={!collapsed.has(row.path)}
            onClick={() => onFolder(row.path)}
            data-action-contextmenu="workbench.menu"
            onContextMenu={(e) => onMenu(e, row.path, true)}
          >
            <StudioIcon name="chevron" className="tree-chevron" />
            <StudioIcon name="folder" />
            <span>{displayName(row)}</span>
          </button>
        ) : (
          <button
            className="workbench-tree-row"
            data-action-click="workbench.file"
            {...workspaceDrag(workspaceRoot, row.path)}
            data-target={row.path}
            key={row.path}
            style={{ paddingInlineStart: 8 + row.depth * 14 }}
            title={row.path}
            aria-current={current === row.path ? "page" : undefined}
            onClick={() => onFile(row.path)}
            data-action-contextmenu="workbench.menu"
            onContextMenu={(e) => onMenu(e, row.path, false)}
          >
            <span />
            <StudioIcon name="file" data-kind={fileKind(row.path) || undefined} />
            <span>{displayName(row)}</span>
            {status.has(row.path) && (
              <em data-status={status.get(row.path)} data-kind={gitStatusIcon(status.get(row.path) ?? "").label}
                title={`${gitStatusIcon(status.get(row.path) ?? "").label} (${status.get(row.path) || "M"})`}>
                <StudioIcon name={gitStatusIcon(status.get(row.path) ?? "").name} aria-hidden="true" />
              </em>
            )}
          </button>
        ),
      )}
      {!rows.length && (
        <p className="workbench-no-files">{t("workbench.no_matching_files")}</p>
      )}
    </div>
    </>
  );
}
