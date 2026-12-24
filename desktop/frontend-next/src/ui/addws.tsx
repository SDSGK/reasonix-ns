import { t } from "../i18n";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import type { HostCapabilities, HubPort, TreeWorkspace } from "../port/hub";
import { AddWorkspaceDialog } from "./AddWorkspaceDialog";
import { setProjectIcon, type ProjectColorId } from "./projectIcon";
import { setProjectAlias } from "./projectAlias";
import type { StudioIconName } from "./StudioIcon";

export interface Adder {
  add: () => void;
  busy: boolean;
  /** True while the headless fallback is asking for a server-side path. */
  pathOpen: boolean;
  addPath: (path: string) => void;
  closePath: () => void;
  /** The form a project is created through, when it is open. */
  dialog: ReactNode;
  /** The folders the form holds, the first one being the workspace itself. */
  sources: string[];
  /** The mark the new project wears. */
  icon: StudioIconName;
  color: ProjectColorId;
  /** The display name typed in the form, and its setter. */
  nameDraft: string;
  setNameDraft: (name: string) => void;
  /** Whether the kernel has a native folder picker. When it does not, the
   *  form still opens — folders are typed in instead of chosen — so a browser
   *  gets the same name/icon/folders form the desktop shell does. */
  canPickFolder: boolean;
  /** Adds a folder to the form: the native picker, or a path the person typed. */
  pickFolder: () => void;
  addSource: (path: string) => void;
  removeSource: (path: string) => void;
  /** Re-pick the folder at an index, replacing it rather than appending. */
  editSource: (index: number) => void;
  setIcon: (icon: StudioIconName) => void;
  setColor: (color: ProjectColorId) => void;
  /** Creates the project the form describes. */
  create: () => void;
}

const LEGACY_CAPABILITIES: HostCapabilities = { pickFolder: true, addWorkspace: true };

/** useAddWorkspace is the one implementation of "open a project", so the
 *  sidebar's entry and the first-run banner cannot drift into two behaviours.
 *  onAdded is what the owner does with the folder once the tree has re-read it. */
export function useAddWorkspace(
  hub: HubPort,
  reload: () => Promise<void>,
  onError: (e: unknown) => void,
  onAdded?: (workspace: TreeWorkspace) => Promise<void>,
): Adder {
  const [busy, setBusy] = useState(false);
  const [pathOpen, setPathOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [sources, setSources] = useState<string[]>([]);
  const [icon, setIcon] = useState<StudioIconName>("folder");
  const [color, setColor] = useState<ProjectColorId>("default");
  const [nameDraft, setNameDraft] = useState("");
  const [canPickFolder, setCanPickFolder] = useState(true);

  const add = useCallback(
    () => {
      if (busy) return;
      setBusy(true);
      void hub
        .hostCapabilities()
        .catch(() => LEGACY_CAPABILITIES)
        .then(async (capabilities) => {
          if (!capabilities.addWorkspace) {
            throw new Error(t("app.this_kernel_does_not_support"));
          }
          // One form for every kernel. A kernel with a native picker offers
          // the choose-folder button; a browser without one types paths into
          // the same form. Either way the person still gets the name, icon and
          // colour controls — a missing picker must not strip the form down to
          // a bare path field.
          setCanPickFolder(capabilities.pickFolder);
          setSources([]);
          setIcon("folder");
          setColor("default");
          setNameDraft("");
          setDialogOpen(true);
        })
        .catch(onError)
        .finally(() => setBusy(false));
    },
    [busy, hub, onError],
  );

  // Choosing a folder fills the list; it does not create anything yet.
  const pickFolder = useCallback(
    () => {
      void hub
        .pickFolder()
        .catch(() => null)
        .then((dir) => {
          if (!dir) return;
          setSources((was) => (was.includes(dir) ? was : [...was, dir]));
        });
    },
    [hub],
  );

  const addSource = useCallback((path: string) => {
    const dir = path.trim();
    if (!dir) return;
    setSources((was) => (was.includes(dir) ? was : [...was, dir]));
  }, []);

  const removeSource = useCallback((path: string) => {
    setSources((was) => was.filter((dir) => dir !== path));
  }, []);

  // A chosen folder can be corrected in place: pick again and replace that
  // slot. If the new path is already another slot, swap the two so no folder
  // is duplicated or silently lost.
  const editSource = useCallback((index: number) => {
    void hub.pickFolder().catch(() => null).then((dir) => {
      if (!dir) return;
      setSources((was) => {
        if (index < 0 || index >= was.length) return was;
        const at = was.indexOf(dir);
        const next = [...was];
        if (at >= 0 && at !== index) {
          next[index] = dir;
          next[at] = was[index];
        } else {
          next[index] = dir;
        }
        return next;
      });
    });
  }, [hub]);

  // The workspace comes first; the rest are extra sources the same project
  // may also write in. A source that cannot be granted does not undo the
  // workspace: it is reported and the project is still there.
  const create = useCallback(
    () => {
      const primary = sources[0];
      if (busy || !primary) return;
      setBusy(true);
      void hub
        .addWorkspace(primary)
        .then(async (workspace) => {
          await reload();
          setProjectIcon(workspace.root, icon, color);
          // Remember the typed display name only when it differs from the
          // folder name; otherwise the sidebar falls back to the folder name.
          const typed = nameDraft.trim();
          if (typed && typed !== workspaceName(primary)) setProjectAlias(workspace.root, typed);
          await onAdded?.(workspace);
          await grantExtraSources(hub, workspace.root, sources.slice(1));
        })
        .then(() => {
          setDialogOpen(false);
          setSources([]);
        })
        .catch((e) => {
          // The error bar sits above the app; an overlay would hide the reason.
          setDialogOpen(false);
          onError(e);
        })
        .finally(() => setBusy(false));
    },
    [busy, hub, reload, onError, onAdded, sources, icon, color, nameDraft],
  );

  const closeDialog = useCallback(() => {
    if (!busy) setDialogOpen(false);
  }, [busy]);

  const addPath = useCallback(
    (raw: string) => {
      const path = raw.trim();
      if (busy || !path) return;
      setBusy(true);
      void hub
        .addWorkspace(path)
        .then(async (workspace) => {
          await reload();
          await onAdded?.(workspace);
        })
        .then(() => setPathOpen(false))
        .catch((e) => {
          // The error bar sits above the app; an overlay would hide the reason.
          setPathOpen(false);
          onError(e);
        })
        .finally(() => setBusy(false));
    },
    [busy, hub, reload, onError, onAdded],
  );

  const closePath = useCallback(() => {
    if (!busy) setPathOpen(false);
  }, [busy]);

  const dialog = dialogOpen ? (
    <AddWorkspaceDialog
      busy={busy}
      sources={sources}
      icon={icon}
      color={color}
      name={workspaceName(sources[0] ?? "")}
      nameDraft={nameDraft}
      onName={setNameDraft}
      canPickFolder={canPickFolder}
      onPickFolder={pickFolder}
      onAddSource={addSource}
      onRemoveSource={removeSource}
      onEditSource={editSource}
      onIcon={setIcon}
      onColor={setColor}
      onSubmit={create}
      onClose={closeDialog}
    />
  ) : null;

  return useMemo(
    () => ({
      add,
      busy,
      pathOpen,
      addPath,
      closePath,
      dialog,
      sources,
      icon,
      color,
      nameDraft,
      setNameDraft,
      canPickFolder,
      pickFolder,
      addSource,
      removeSource,
      editSource,
      setIcon,
      setColor,
      create,
    }),
    [add, busy, pathOpen, addPath, closePath, dialog, sources, icon, color, nameDraft, canPickFolder, pickFolder, addSource, removeSource, editSource, create],
  );
}

/** The name a workspace is born with: the folder's own. */
function workspaceName(dir: string): string {
  const parts = dir.replace(/[/\\]+$/, "").split(/[/\\]/);
  return parts[parts.length - 1] ?? dir;
}

/** grantExtraSources gives a project its extra folders. The grant lives on the
 *  project's own runtime, so a source that has no runtime yet is left for the
 *  settings surface rather than dropped. */
async function grantExtraSources(hub: HubPort, root: string, extras: string[]): Promise<void> {
  if (!extras.length) return;
  try {
    const runtimes = await hub.runtimes();
    const rt = runtimes.find((r) => r.root === root);
    if (!rt) return;
    const port = hub.portFor(rt);
    for (const dir of extras) {
      try {
        await port.addWorkspaceRoot(dir);
      } catch {
        // A source the kernel refused is the user's to see; the project stands.
      }
    }
  } catch {
    // A kernel that cannot be asked has no runtime to grant on.
  }
}
