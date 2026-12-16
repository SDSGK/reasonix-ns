import { useSyncExternalStore } from "react";

// What one conversation changed, as the kernel accounted it. Unlike the
// workspace's whole git diff, this belongs to a single session: the kernel
// keeps each conversation's own net, so a new pane starts from nothing and
// never inherits another session's edits. Each `session_changes_updated` frame
// is a full snapshot, not a delta — adopting replaces what was there.
export interface SessionChanges {
  files: { path: string; kind: string; added: number; removed: number; diff?: string; binary?: boolean }[];
  added: number;
  removed: number;
}

export interface SessionChangesStore {
  get(): SessionChanges | null;
  subscribe(fn: () => void): () => void;
  adopt(next: SessionChanges): void;
  clear(): void;
}

function createStore(): SessionChangesStore {
  let current: SessionChanges | null = null;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((fn) => fn());
  return {
    get: () => current,
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    adopt: (next) => {
      // An unchanged snapshot repaints every pane that is watching; skip it.
      if (current && JSON.stringify(current) === JSON.stringify(next)) return;
      current = next;
      emit();
    },
    clear: () => { if (current) { current = null; emit(); } },
  };
}

// Keyed by pane/session id, not by port: two panes can talk to the same kernel
// yet must show their own conversation's changes.
const perSession = new Map<string, SessionChangesStore>();

export function sessionChangesOf(id: string): SessionChangesStore {
  let store = perSession.get(id);
  if (!store) perSession.set(id, (store = createStore()));
  return store;
}

export function useSessionChanges(id: string): SessionChanges | null {
  const store = sessionChangesOf(id);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
