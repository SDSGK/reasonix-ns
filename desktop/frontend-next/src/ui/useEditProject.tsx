import { useCallback, useState, type ReactNode } from "react";
import type { HubPort, TreeWorkspace } from "../port/hub";
import { AddWorkspaceDialog } from "./AddWorkspaceDialog";
import { setProjectAlias } from "./projectAlias";
import { setProjectIcon, type ProjectColorId } from "./projectIcon";
import type { StudioIconName } from "./StudioIcon";

/** Editing a project's name, mark and folders in one form. The kernel owns
 *  the folder grants (primary + extra), while the alias and mark live in the
 *  machine's local stores; saving reconciles all three together. */
export function useEditProject(hub: HubPort, reload: () => Promise<void>, onError: (e: unknown) => void) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [root, setRoot] = useState("");
  const [sources, setSources] = useState<string[]>([]);
  const [originalExtra, setOriginalExtra] = useState<string[]>([]);
  const [nameDraft, setNameDraft] = useState("");
  const [icon, setIcon] = useState<StudioIconName>("folder");
  const [color, setColor] = useState<ProjectColorId>("default");
  const [canPickFolder, setCanPickFolder] = useState(true);

  const openFor = useCallback(async (ws: TreeWorkspace, alias?: string, mark?: { icon: StudioIconName; color: ProjectColorId }) => {
    setRoot(ws.root);
    setNameDraft(alias ?? "");
    setIcon(mark?.icon ?? "folder");
    setColor(mark?.color ?? "default");
    // Granted extras come from /tree's extraRoots, which works even when the
    // project has no open pane. Keep the primary slot unique so the form never
    // shows the same folder twice.
    const extras = [...new Set((ws.extraRoots ?? []).filter((r) => r !== ws.root))];
    setSources([ws.root, ...extras]);
    setOriginalExtra(extras);
    setOpen(true);
    try {
      const caps = await hub.hostCapabilities();
      setCanPickFolder(caps.pickFolder);
    } catch {
      setCanPickFolder(true);
    }
  }, [hub]);

  const close = useCallback(() => { if (!busy) setOpen(false); }, [busy]);

  const save = useCallback(async () => {
    if (busy || !root || sources.length === 0) return;
    setBusy(true);
    try {
      setProjectAlias(root, nameDraft.trim());
      setProjectIcon(root, icon, color);
      const extras = sources.slice(1);
      const removed = originalExtra.filter((dir) => !extras.includes(dir));
      const added = extras.filter((dir) => !originalExtra.includes(dir));
      if (added.length || removed.length) {
        await hub.editProjectExtraRoots(root, added, removed);
      }
      await reload();
      setOpen(false);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  }, [busy, root, sources, nameDraft, icon, color, originalExtra, hub, reload, onError]);

  const replaceSource = useCallback((index: number) => {
    void hub.pickFolder().catch(() => null).then((dir) => {
      if (!dir) return;
      setSources((was) => {
        if (index < 0 || index >= was.length) return was;
        const at = was.indexOf(dir);
        const next = [...was];
        if (at >= 0 && at !== index) { next[index] = dir; next[at] = was[index]; }
        else next[index] = dir;
        return next;
      });
    });
  }, [hub]);

  const addSource = useCallback((path: string) => {
    const dir = path.trim();
    if (!dir) return;
    setSources((was) => (was.includes(dir) ? was : [...was, dir]));
  }, []);

  const removeSource = useCallback((path: string) => {
    setSources((was) => was.filter((dir) => dir !== path));
  }, []);

  const dialog: ReactNode = open ? (
    <AddWorkspaceDialog
      mode="edit"
      busy={busy}
      sources={sources}
      icon={icon}
      color={color}
      name={root.split(/[\\/]/).at(-1) || root}
      nameDraft={nameDraft}
      onName={setNameDraft}
      canPickFolder={canPickFolder}
      onPickFolder={() => void hub.pickFolder().catch(() => null).then((dir) => { if (dir) addSource(dir); })}
      onAddSource={addSource}
      onRemoveSource={removeSource}
      onEditSource={replaceSource}
      onIcon={setIcon}
      onColor={setColor}
      onSubmit={() => void save()}
      onClose={close}
    />
  ) : null;

  return { openFor, dialog };
}
