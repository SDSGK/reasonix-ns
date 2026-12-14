import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FileMode } from "./WorkbenchFileBar";

// A change the conversation recorded, opened against the record itself: the
// worktree's state now is not what the delivery is about.
//
// The record is shown until the reader picks a view of their own, because a
// view they pick is about the file as it is now.
export interface DeliveredDiff {
  /** The diff to show for this path, or "" when the file is not the record. */
  shown: (path: string) => string;
  /** Records the diff a delivery left for a path. */
  take: (path: string, diff: string) => void;
  /** Chooses a view, dropping the record. */
  choose: (mode: FileMode) => void;
}

export function useDeliveredDiff({
  path, readable, hasDocument, source, setMode,
}: {
  path: string;
  readable: boolean;
  hasDocument: boolean;
  source: boolean;
  setMode: (mode: FileMode | ((m: FileMode) => FileMode)) => void;
}): DeliveredDiff {
  const [snapshot, setSnapshot] = useState<{ path: string; diff: string } | null>(null);

  const shown = useCallback(
    (p: string) => (snapshot && snapshot.path === p ? snapshot.diff : ""),
    [snapshot],
  );

  const take = useCallback((p: string, diff: string) => setSnapshot({ path: p, diff }), []);
  const clear = useCallback(() => setSnapshot(null), []);
  const choose = useCallback((mode: FileMode) => { clear(); setMode(mode); }, [clear, setMode]);

  const current = shown(path);
  useEffect(() => {
    setMode((m) => {
      // A snapshot the conversation left behind is shown against the record,
      // whatever the file looks like now, so the diff view stays.
      if (current && m === "diff") return m;
      return m === "diff" && source ? m : hasDocument ? "document" : readable ? "read" : "file";
    });
  }, [path, readable, hasDocument, source, current, setMode]);

  return useMemo(() => ({ shown, take, choose }), [shown, take, choose]);
}

// useOpenDeliveredFile opens a file the conversation linked, once: the
// workbench reports it taken, so a later press on Files, or anything else
// that re-renders it, finds nothing to replay. A diff arrives with the path it
// belongs to, and the workbench shows that record rather than the worktree's
// own state.
export function useOpenDeliveredFile(
  fileRequest: { path: string; diff?: string; consumed?: () => void } | undefined,
  openFile: (path: string) => void,
  take: (path: string, diff: string) => void,
  setMode: (mode: FileMode) => void,
): void {
  // A delivered file is a request, not a reaction to every render. Opening it
  // changes which tab is active, which changes openFile's identity in the
  // preview-tab workbench; without a request guard the effect would replay and
  // keep reopening the same file.
  const handled = useRef<{ path: string; diff?: string; consumed?: () => void } | null>(null);
  useEffect(() => {
    if (!fileRequest) {
      handled.current = null;
      return;
    }
    if (handled.current === fileRequest) return;
    handled.current = fileRequest;
    openFile(fileRequest.path);
    if (fileRequest.diff) {
      take(fileRequest.path, fileRequest.diff);
      setMode("diff");
    }
    fileRequest.consumed?.();
  }, [fileRequest, openFile, take, setMode]);
}
