// Which conversations were opened as new ones.
//
// The kernel cannot tell a new conversation from an old one once it is open:
// both panes show a session, and a new conversation may even land on a pane
// that is already on screen. Only the request that opened it knows, so the
// open path says so here and the pane reads it — when it mounts, and again
// when a request reuses a pane that is already there.

type Listener = (paneId: string) => void;

const marks = new Map<string, number>();
const listeners = new Set<Listener>();

/** Says that this pane opens a new conversation. */
export function markOpenedNew(paneId: string): void {
  if (!paneId) return;
  marks.set(paneId, (marks.get(paneId) ?? 0) + 1);
  listeners.forEach((fn) => fn(paneId));
}

/** How many new conversations this pane was opened for. */
export function openedNewCount(paneId: string): number {
  return marks.get(paneId) ?? 0;
}

/** Watches for panes that were opened as new conversations. */
export function watchOpenedNew(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
