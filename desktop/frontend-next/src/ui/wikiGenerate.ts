// Wiki generation happens in a separate conversation opened from the workbench
// wiki page. Three things have to cross that gap:
//  1. the new session must become the visible pane (the person watches it work);
//  2. every workbench wiki page — each pane keeps its own instance — must know
//     a generation is in flight for a project, so it can say so;
//  3. when the wiki file is written, every such page must re-read, whether or
//     not it is the one that started the generation.
// The workbench layer cannot reach the App's focusPane directly and the panes
// do not share component state, so all three travel through this external
// store — the same shape treewake uses for its refresh signal.

export interface FocusRequest {
  id: string;
  nonce: number;
}

let focusRequest: FocusRequest | null = null;

/** Per-project generation state. `active` shows the busy state on every wiki
 *  page for that project; `revision` bumps once the file is written, telling
 *  every page to re-read. */
export interface GenerationState {
  active: boolean;
  revision: number;
}

const generations = new Map<string, GenerationState>();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

function stateFor(root: string): GenerationState {
  let s = generations.get(root);
  if (!s) { s = { active: false, revision: 0 }; generations.set(root, s); }
  return s;
}

/** Ask the window to show the pane the wiki is being generated in. The nonce
 *  makes two requests for the same pane distinct, so a repeat generation still
 *  re-focuses. */
export function requestWikiFocus(id: string): void {
  focusRequest = { id, nonce: (focusRequest?.nonce ?? 0) + 1 };
  emit();
}

/** Snapshot for useSyncExternalStore. Stable between requests. */
export function wikiFocusRequest(): FocusRequest | null {
  return focusRequest;
}

/** Mark a project's wiki generation as started. Every wiki page shows busy. */
export function beginWikiGeneration(root: string): void {
  const s = stateFor(root);
  generations.set(root, { active: true, revision: s.revision });
  emit();
}

/** Mark it finished and bump the revision so every wiki page re-reads. */
export function endWikiGeneration(root: string): void {
  const s = stateFor(root);
  generations.set(root, { active: false, revision: s.revision + 1 });
  emit();
}

/** Snapshot of a project's generation state. Returns a stable object reference
 *  until the next begin/end, as useSyncExternalStore requires. */
export function wikiGeneration(root: string): GenerationState {
  return stateFor(root);
}

const WATCH_INTERVAL_MS = 2000;
const WATCH_DEADLINE_MS = 5 * 60 * 1000;
const watches = new Map<string, ReturnType<typeof setTimeout>>();

/** Poll a project's wiki until it gains content, then end the generation so
 *  every page re-reads. Kept in the module, not in a component, so switching
 *  panes — which mounts a different wiki page — cannot cancel the watch. The
 *  reader is supplied by the caller (it is the hub's workspaceWiki bound to a
 *  root); returning a value with a non-empty summary or diagrams counts as done. */
export function watchWikiResult(
  root: string,
  baseline: string,
  read: () => Promise<{ exists: boolean; doc?: string; summary?: string; diagrams?: unknown[] }>,
  textOf: (w: { exists: boolean; doc?: string; summary?: string; diagrams?: unknown[] }) => string,
): void {
  const previous = watches.get(root);
  if (previous !== undefined) clearTimeout(previous);
  const deadline = Date.now() + WATCH_DEADLINE_MS;
  const tick = () => {
    void Promise.resolve()
      .then(read)
      .then((w) => {
        const text = textOf(w);
        const ready = (w.exists || !!w.diagrams?.length) && (text || !!w.diagrams?.length) && text !== baseline;
        if (ready) { watches.delete(root); endWikiGeneration(root); return; }
        if (Date.now() >= deadline) { watches.delete(root); endWikiGeneration(root); return; }
        watches.set(root, setTimeout(tick, WATCH_INTERVAL_MS));
      })
      .catch(() => {
        // A transient read failure must not end the watch; try until deadline.
        if (Date.now() < deadline) watches.set(root, setTimeout(tick, WATCH_INTERVAL_MS));
        else { watches.delete(root); endWikiGeneration(root); }
      });
  };
  tick();
}

/** Subscribe to focus requests and generation changes. Returns the disposer. */
export function watchWikiFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Test-only: clear all module state so fixtures start clean. */
export function resetWikiStore(): void {
  focusRequest = null;
  generations.clear();
  for (const t of watches.values()) clearTimeout(t);
  watches.clear();
}
