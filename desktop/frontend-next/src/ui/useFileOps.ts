import { useCallback, useRef, useSyncExternalStore } from "react";
import type { AgentPort } from "../port/port";
import { t } from "../i18n";
import { reason } from "../i18n/kernel";
import { refreshFileTrees } from "./fileTreeRefresh";
import { pushNote } from "../state/toasts";

type Action = "copy" | "cut" | "rename" | "delete" | "mkdir" | "touch";

// One clipboard for both trees: copy here, paste there. It is a subscribed
// store so a copy in the sidebar makes 粘贴 appear in the workbench menu too.
export interface FileClipboard { root: string; path: string; cut: boolean }
let clipboard: FileClipboard | null = null;
const clipListeners = new Set<() => void>();
const setClipboard = (v: FileClipboard | null) => { clipboard = v; clipListeners.forEach((fn) => fn()); };
/** Clear the shared clipboard between sessions/tests. */
export function clearFileClipboard() { setClipboard(null); }
const subClip = (fn: () => void) => { clipListeners.add(fn); return () => { clipListeners.delete(fn); }; };
const clipSnapshot = () => clipboard;
function useClipboard(): FileClipboard | null {
  return useSyncExternalStore(subClip, clipSnapshot, clipSnapshot);
}

export function useFileOps(port: AgentPort, root: string, onError?: (text: string) => void) {
  const portRef = useRef(port);
  portRef.current = port;
  const fail = useCallback((e: unknown) => {
    const text = t("workbench.fileop.failed", { detail: reason(e) });
    if (onError) onError(text); else pushNote(text);
  }, [onError]);

  const run = useCallback(async (op: Parameters<AgentPort["workspaceOp"]>[0]) => {
    try {
      const out = await portRef.current.workspaceOp(op, root);
      if (out.conflict && op.action === "delete" && !op.permanent) {
        // Trash was not possible. Ask once more before removing for good.
        if (window.confirm(t("workbench.fileop.trash_failed_ask"))) {
          await portRef.current.workspaceOp({ ...op, permanent: true }, root);
        } else {
          return;
        }
      }
      refreshFileTrees();
    } catch (e) {
      fail(e);
    }
  }, [root, fail]);

  const onFileOp = useCallback((action: Action, path: string) => {
    // A trailing slash on a create action means "this row is a folder": the
    // new entry goes inside it. Renames/deletes keep the exact path.
    const dir = (action === "mkdir" || action === "touch") && path.endsWith("/");
    const clean = dir ? path.slice(0, -1) : path;
    const parent = dir ? clean : (clean.includes("/") ? clean.slice(0, clean.lastIndexOf("/")) : "");
    const name = clean.split("/").at(-1) ?? clean;
    switch (action) {
      case "copy":
      case "cut":
        setClipboard({ root, path, cut: action === "cut" });
        pushNote(t("workbench.fileop.copied"));
        break;
      case "rename": {
        const next = window.prompt(t("workbench.fileop.rename"), name);
        if (!next || next === name) return;
        void run({ action: "rename", path, to: parent ? `${parent}/${next}` : next });
        break;
      }
      case "delete":
        // Trash first; a conflict from the op is what escalates the question.
        if (window.confirm(t("workbench.fileop.delete_ask", { name }))) void run({ action: "delete", path });
        break;
      case "mkdir": {
        const dir = window.prompt(t("workbench.fileop.new_folder"), "");
        if (!dir) return;
        void run({ action: "mkdir", path: parent, name: dir });
        break;
      }
      case "touch": {
        const file = window.prompt(t("workbench.fileop.new_file"), "");
        if (!file) return;
        void run({ action: "touch", path: parent, name: file });
        break;
      }
    }
  }, [root, run]);

  const currentClip = useClipboard();
  const onPaste = useCallback((target: string) => {
    const item = currentClip;
    if (!item) return;
    const name = item.path.split("/").at(-1) ?? item.path;
    const to = target ? `${target}/${name}` : name;
    setClipboard(null);
    void run({ action: item.cut ? "move" : "copy", path: item.path, to });
  }, [run, currentClip]);

  const canPaste = !!currentClip;
  return { onFileOp, onPaste, canPaste };
}
