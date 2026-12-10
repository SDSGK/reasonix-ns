import { useSyncExternalStore } from "react";
import type { SubagentRun } from "../port/subagent";

// The delegate rail's summary and its panel: the chrome's badge names the
// session's sub-agents, and the panel itself is drawn by the focused pane,
// which owns the tasks. The window holds both so neither side reaches across.
// The counts are sub-agents, not dispatches: one dispatch may have opened
// several, and the badge says how many there are.
export interface AgentsRailSummary {
  running: number;
  /** Waiting for a slot: counted apart, because a run that waits has not
   *  broken and is not working either. */
  queued: number;
  done: number;
  failed: number;
  total: number;
}

// Everything the rail holds belongs to the pane that owns it, and is filed
// under that pane's scope. A window shows one session's sub-agents at a
// time: another session's counts are none of its business, and a session
// that goes quiet must leave nothing behind for the next one to read.
const summaries = new Map<string, AgentsRailSummary>();
// The panes whose delegate panel is open. Opening it belongs to the pane
// that drew it, so a panel left open in one session does not greet the next.
const decks = new Set<string>();
// The runs the kernel last named: which sub-agent is which, where it stands,
// how long it has been at it and what it weighed. The deck reads them to say
// which one is which; the workbench's tabs read them to say whether a run is
// still working. Both live here because they are the same list.
const runLists = new Map<string, SubagentRun[]>();
// How many places are waiting for that list. Nothing reads the kernel's runs
// until something does, and a window that shows neither the deck nor a
// sub-agent's tab pays nothing for the read.
const watchers = new Map<string, number>();
// The list a pane without one of its own reads: the same emptiness, every
// time, so a reader does not see a new array and think something changed.
const NO_RUNS: SubagentRun[] = [];
const listeners = new Set<() => void>();

const publish = () => {
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** setAgentsRail reports what a pane's delegate rail holds. A pane with no
 *  delegates of its own says so with nothing, which is what clears the
 *  badge when the reader moves to a session that spawned none. */
export function setAgentsRail(scope: string, next: AgentsRailSummary | null): void {
  if (!next) summaries.delete(scope);
  else if (!sameSummary(summaries.get(scope), next)) summaries.set(scope, next);
  else return;
  publish();
}

/** useAgentsRail reads a pane's rail summary, for the chrome's badge. */
export function useAgentsRail(scope: string): AgentsRailSummary | null {
  return useSyncExternalStore(subscribe, () => summaries.get(scope) ?? null, () => summaries.get(scope) ?? null);
}

/** setAgentDeckOpen opens or closes a pane's delegate panel. */
export function setAgentDeckOpen(scope: string, open: boolean): void {
  if (open) decks.add(scope);
  else decks.delete(scope);
  publish();
}

/** toggleAgentDeck opens a pane's delegate panel, or closes it if it is open. */
export function toggleAgentDeck(scope: string): void {
  if (decks.has(scope)) decks.delete(scope);
  else decks.add(scope);
  publish();
}

/** useAgentDeckOpen reads whether a pane's delegate panel is open. */
export function useAgentDeckOpen(scope: string): boolean {
  return useSyncExternalStore(subscribe, () => decks.has(scope), () => decks.has(scope));
}

/** setSubagentRuns publishes the runs the kernel last named for a pane. A
 *  list that says the same as the one before it is not published again: the
 *  deck and the tabs redraw on every publish, and a poll that found nothing
 *  new should leave them alone. */
export function setSubagentRuns(scope: string, next: SubagentRun[]): void {
  if (sameRuns(runLists.get(scope) ?? NO_RUNS, next)) return;
  runLists.set(scope, next);
  publish();
}

/** useSubagentRuns reads the runs a pane last saw. */
export function useSubagentRuns(scope: string): SubagentRun[] {
  return useSyncExternalStore(subscribe, () => runLists.get(scope) ?? NO_RUNS, () => runLists.get(scope) ?? NO_RUNS);
}

/** watchSubagentRuns says that something is waiting for a pane's runs, so
 *  the kernel is asked for them again and again. It returns the release: the
 *  read stops when the last watcher is gone. */
export function watchSubagentRuns(scope: string): () => void {
  watchers.set(scope, (watchers.get(scope) ?? 0) + 1);
  publish();
  return () => {
    watchers.set(scope, Math.max(0, (watchers.get(scope) ?? 1) - 1));
    publish();
  };
}

/** useSubagentRunsWatched tells whether anything is waiting for a pane's runs. */
export function useSubagentRunsWatched(scope: string): boolean {
  return useSyncExternalStore(subscribe, () => (watchers.get(scope) ?? 0) > 0, () => (watchers.get(scope) ?? 0) > 0);
}

/** sameSummary is whether two readings of a rail say the same thing. */
function sameSummary(a: AgentsRailSummary | undefined, b: AgentsRailSummary): boolean {
  return !!a && a.running === b.running && a.queued === b.queued && a.done === b.done && a.failed === b.failed && a.total === b.total;
}

/** sameRuns is whether two lists say the same thing: the same runs, in the
 *  same state, with the same weight. */
function sameRuns(a: SubagentRun[], b: SubagentRun[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((run, i) => {
    const other = b[i];
    return (
      run.ref === other.ref &&
      run.name === other.name &&
      run.state === other.state &&
      run.updatedAt === other.updatedAt &&
      run.tokens === other.tokens &&
      run.parentCall === other.parentCall
    );
  });
}

// The badge in the window chrome is what the deck opens from, so the deck
// reads where the badge is rather than guessing a corner of the window. The
// chrome owns the badge; this only finds it, and finds it again whenever the
// chrome re-draws it.

/** agentRailBadge is the badge the deck hangs from, or null when the chrome
 *  is not on screen. */
export function agentRailBadge(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".agentrail-badge");
}

/** focusAgentRailBadge hands the focus back to the badge that opened the
 *  deck, so closing it leaves the keyboard where it started. */
export function focusAgentRailBadge(): void {
  agentRailBadge()?.focus();
}

/** A rectangle on screen, and the box that has to fit beside it. */
export interface DeckAnchor {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface DeckBox {
  width: number;
  height: number;
}

/** deckSpot is where the deck's top-left goes for a badge at `anchor`: under
 *  the badge, flush with the badge's own edge — its right edge when the badge
 *  sits on the right of the window, its left edge otherwise — and above it
 *  only when the window has no room below. The numbers are on-screen ones;
 *  the caller writes them back through place.ts, which divides out the zoom. */
export function deckSpot(
  anchor: DeckAnchor,
  box: DeckBox,
  viewport: { width: number; height: number },
  gap = 8,
): { x: number; y: number } {
  const middle = anchor.left + (anchor.right - anchor.left) / 2;
  const x = middle > viewport.width / 2 ? anchor.right - box.width : anchor.left;
  const below = anchor.bottom + gap;
  const above = anchor.top - gap - box.height;
  const y = below + box.height <= viewport.height - 6 || above < 6 ? below : above;
  return { x, y };
}
