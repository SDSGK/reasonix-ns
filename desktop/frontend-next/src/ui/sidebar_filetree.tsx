// The sidebar's "files" tab: a lazy, per-project file tree. Extracted from
// Workspaces.tsx so the rail's main view stays within the repo's file budget.
import { memo, useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { t } from "../i18n";
import { reason } from "../i18n/kernel";
import type { AgentPort } from "../port/port";
import type { TreeWorkspace } from "../port/hub";
import { sidebarFileTree } from "./ProjectsHeader";
import { treeRows } from "./workbench_tree";
import { workspaceDrag } from "./filedrag";
import { fileKind } from "./fileKind";
import { StudioIcon } from "./StudioIcon";
import { WsMark } from "./WsMark";
import { useTreeKeys } from "./tree";
import { WorkbenchFileMenu, type FileMenu } from "./WorkbenchFileMenu";
import { useFileOps } from "./useFileOps";
import { useFileTreeRevision } from "./fileTreeRefresh";
import { grantedFilePath } from "./grantedfiles";

export const fileKey = (root: string) => `file:${root}`;

// Which folders a reader opened, kept for this page session only. Lifting the
// set out of the component means switching tabs or projects keeps the tree
// where they left it; nothing is written to disk, so a reload starts fresh.
// Only the folder paths are remembered, never the rows beneath them — those
// are fetched again on mount, so the tree cannot accumulate stale rows.
const openedFolders = new Map<string, Set<string>>();
const openedListeners = new Set<() => void>();
const openedOf = (root: string) => openedFolders.get(root) ?? new Set<string>();
// A tick, not openedFolders.size: toggling a folder in an already-open project
// replaces that root's Set without changing the map's size, so a size-based
// snapshot made useSyncExternalStore skip the re-render — the row stayed open
// until some unrelated state change repainted the tree. Every write bumps it.
let openedTick = 0;
const rememberOpened = (root: string, paths: Set<string>) => {
  openedFolders.set(root, paths);
  openedTick++;
  openedListeners.forEach((fn) => fn());
};
const subscribeOpened = (fn: () => void) => {
  openedListeners.add(fn);
  return () => { openedListeners.delete(fn); };
};
const openedVersion = () => openedTick;

// A page reload starts with no folders open; tests use this to model one.
export const resetOpenedFoldersForTest = () => {
  openedFolders.clear();
  openedTick++;
  openedListeners.forEach((fn) => fn());
};


// Named kind values keep the click handler free of action-looking string
// literals, which the action census would otherwise read as an action id.
const FILE = "file" as const;
const FILE_ACTION = "workbench.file" as const;
const FOLDER_ACTION = "workbench.folder" as const;

// One root of one project's file tree. Mounted only while its project row is
// open, so a rail full of projects never builds trees nobody asked to see.
const SidebarFileTree = memo(function SidebarFileTree({ port, root, writable, drafts, onOpenFile }: {
  port: AgentPort; root: string; writable: boolean; drafts: string[]; onOpenFile: (path: string) => void;
}) {
  const [files, setFiles] = useState<string[]>([]);
  const [directories, setDirectories] = useState<string[]>([]);
  // Folders the reader opened this page session. Only paths are remembered;
  // rows beneath them are fetched afresh on mount, so the tree never grows
  // stale. A reload starts from scratch — nothing is written to storage.
  useSyncExternalStore(subscribeOpened, openedVersion, openedVersion);
  const opened = openedOf(root);
  const [failure, setFailure] = useState("");
  const [menu, setMenu] = useState<(FileMenu & { id: number }) | null>(null);
  const ops = useFileOps(port, root, setFailure);
  const treeRevision = useFileTreeRevision();
  const draftsKey = drafts.join("\n");
  useEffect(() => {
    sidebarFileTree.open(fileKey(root));
    return () => sidebarFileTree.close(fileKey(root));
  }, [root]);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        // Only the outermost layer is rendered up front. Anything deeper is
        // fetched by the click that opens it, so a rail of projects stays
        // cheap. Folders the reader had open are restored by fetching just
        // their contents again — never by keeping old rows around.
        const top = await port.workspaceFiles("", "", false, root);
        let listedFiles = [...top.files, ...drafts];
        let listedDirs = [...top.directories];
        const wanted = openedOf(root);
        for (const folder of wanted) {
          try {
            const part = await port.workspaceFiles(folder, "", false, root);
            listedFiles = [...listedFiles, ...part.files];
            listedDirs = [...listedDirs, ...part.directories];
          } catch { /* a folder that vanished is simply no longer shown */ }
        }
        if (!live) return;
        setFiles([...new Set(listedFiles)]);
        setDirectories([...new Set(listedDirs)]);
        setFailure("");
      } catch (e) {
        if (live) setFailure(reason(e));
      }
    })();
    return () => { live = false; };
  }, [port, root, draftsKey, treeRevision]);

  // treeRows takes the folders that are folded. Only what the reader opened
  // is unfolded; every other folder starts collapsed.
  const closed = new Set(directories.filter((dir) => !opened.has(dir)));
  const toggle = async (path: string) => {
    if (opened.has(path)) {
      const next = new Set(opened); next.delete(path);
      rememberOpened(root, next);
      return;
    }
    try {
      const part = await port.workspaceFiles(path, "", false, root);
      setFiles((v) => [...new Set([...v, ...part.files])]);
      setDirectories((v) => [...new Set([...v, ...part.directories])]);
      const next = new Set(opened); next.add(path);
      rememberOpened(root, next);
      setFailure("");
    } catch (e) { setFailure(reason(e)); }
  };
  const rows = treeRows(files, directories, "", closed);
  const activate = (row: (typeof rows)[number]) => {
    if (row.kind === FILE) {
      const disk = `${root.replace(/[\\/]+$/, "")}/${row.path}`;
      // A granted folder is read-only and opened through the workbench's
      // keyed path; the primary root keeps its plain absolute path.
      onOpenFile(writable ? disk : grantedFilePath(root, row.path));
    } else void toggle(row.path);
  };
  return (
    <div className="sidebar-filelist"
      data-action-contextmenu="workspace.root-menu"
      onContextMenu={(e) => {
        if (!writable) return;
        // Right-clicking the empty area (not a file row) targets the project
        // root, so a top-level file/folder can be created there.
        if ((e.target as HTMLElement).closest(".workbench-tree-row")) return;
        e.preventDefault();
        setMenu({ path: "", folder: true, x: e.clientX, y: e.clientY, anchor: e.currentTarget, id: Date.now() });
      }}>
      {failure && <p className="sidebar-file-error" role="alert">{failure}</p>}
      {rows.map((row) => (
        <button key={`${row.kind}:${row.path}`} type="button"
          className="workbench-tree-row sidebar-file-row"
          data-action-click={row.kind === FILE ? FILE_ACTION : FOLDER_ACTION}
          {...workspaceDrag(writable ? root : undefined, row.path)}
          data-target={row.path}
          style={{ paddingInlineStart: 10 + row.depth * 14 }}
          aria-expanded={row.kind === "folder" ? !closed.has(row.path) : undefined}
          title={row.path}
          onContextMenu={(e) => {
            if (!writable) return;
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            const keyed = e.clientX === 0 && e.clientY === 0;
            setMenu({ path: row.path, folder: row.kind === "folder", anchor: e.currentTarget, x: keyed ? r.left + 16 : e.clientX, y: keyed ? r.bottom : e.clientY, id: Date.now() });
          }}
          onClick={() => activate(row)}>
          <StudioIcon name={row.kind === "folder" ? "chevron" : "file"}
            className={row.kind === "folder" ? "tree-chevron" : undefined}
            data-kind={row.kind === "file" ? fileKind(row.path) || undefined : undefined} />
          <span>{row.name}</span>
        </button>
      ))}
      {!rows.length && !failure && <p className="workbench-no-files">{t("workbench.no_matching_files")}</p>}
      {menu && <WorkbenchFileMenu menu={menu} root={root} revealable={false} platform=""
        onReveal={() => {}} onClose={() => setMenu(null)}
        onFileOp={(a, p, at) => ops.onFileOp(a, p, at)} canPaste={ops.canPaste}
        onPaste={(target) => ops.onPaste(target)} />}
    </div>
  );
});

// A project with several folders gets one root section each — no merging, no
// dropped root. Everything under it is built lazily by SidebarFileTree.
const SidebarProjectFiles = memo(function SidebarProjectFiles({ ws, label, portOf, shut, onToggle, onOpenFile, drafts }: {
  ws: TreeWorkspace; label: string; portOf: (root: string) => AgentPort; shut: boolean;
  onToggle: () => void; onOpenFile: (path: string) => void; drafts: Record<string, string[]>;
}) {
  // extraRoots are the folders the user granted this project (from
  // project-grants.json), not worktree grouping directories. Show each one as
  // its own tree under the project, labelled (主)/(辅) like the galaxy.
  const extras = [...new Set((ws.extraRoots ?? []).filter((root) => root !== ws.root))];
  const roots = [ws.root, ...extras];
  const named = extras.length > 0;
  return (
    <div className="wsnode sidebar-files-node" data-multi-root={named ? "" : undefined}>
      <div className="wsrow ds-proj sidebar-fileproj" role="treeitem" aria-level={1} aria-expanded={!shut}
        data-target={fileKey(ws.root)} tabIndex={0} onClick={onToggle}
        onKeyDown={(ev) => {
          if (ev.target !== ev.currentTarget || !(ev.key === "Enter" || ev.key === " ")) return;
          ev.preventDefault(); ev.stopPropagation(); onToggle();
        }}>
        <WsMark open={!shut} />
        <span className="wsname ds-title" title={`${label} — ${ws.root}`}>{label}</span>
      </div>
      {!shut && (
        <div className="ws-children" data-open="" data-kids={fileKey(ws.root)}>
          <div className="kids">
            {roots.map((root, i) => (
              <div className="sidebar-file-root" key={root}>
                {named && <div className="sidebar-file-root-head" title={root} role="treeitem" aria-level={2}>
                  <StudioIcon name="folder" />
                  {i === 0 ? t("session.folder_primary", { name: label })
                    : extras.length > 1 ? t("session.folder_extra_n", { name: label, n: i })
                    : t("session.folder_extra", { name: label })}
                </div>}
                <SidebarFileTree port={portOf(root)} root={root} writable={i === 0}
                  drafts={drafts[root] ?? []} onOpenFile={onOpenFile} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});

interface FilesViewProps {
  shownTree: TreeWorkspace[];
  label: (ws: TreeWorkspace) => string;
  portOf: (root: string) => AgentPort;
  fileFolded: Set<string>;
  onFileFold: (root: string, folded: boolean) => void;
  currentRoot: string;
  onOpenFile: (path: string) => void;
  draftFiles: Record<string, string[]>;
  treeKeys: ReturnType<typeof useTreeKeys>;
  focused: RefObject<HTMLElement | null>;
}

export function SidebarFilesView({ shownTree, label, portOf, fileFolded, onFileFold, onOpenFile, draftFiles, treeKeys, focused }: FilesViewProps) {
  return (
    <div className="scroll">
      <div role="tree" aria-label={t("session.files_by_project")} className="sidebar-filetree" data-action-keydown="tree.navigate" ref={treeKeys.ref} onKeyDown={treeKeys.onKeyDown}
        onFocus={(ev) => { (focused as { current: HTMLElement | null }).current = ev.target as HTMLElement; }}>
        {shownTree.map((ws) => (
          <SidebarProjectFiles key={ws.root} ws={ws} label={label(ws)} portOf={portOf}
            shut={fileFolded.has(ws.root)}
            onToggle={() => onFileFold(ws.root, !fileFolded.has(ws.root))}
            onOpenFile={onOpenFile} drafts={draftFiles} />
        ))}
      </div>
    </div>
  );
}
