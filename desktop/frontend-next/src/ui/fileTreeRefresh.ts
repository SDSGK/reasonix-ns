import { useSyncExternalStore } from "react";

// A file-tree write in one place is a change to the disk the other trees read.
// Both the sidebar and the workbench subscribe to this one signal, so an edit
// made in either is seen by the other without either knowing the other exists.
let tick = 0;
const listeners = new Set<() => void>();

/** Bump after a successful file-tree write; every tree re-reads once. */
export function refreshFileTrees(): void {
  tick++;
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
const snapshot = () => tick;

/** A value that changes on every file-tree write, for use in a read effect's
 *  dependencies. */
export function useFileTreeRevision(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
