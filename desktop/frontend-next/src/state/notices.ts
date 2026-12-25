import { useSyncExternalStore, type ReactNode } from "react";

// One subscription-backed centre for every notice the window pushes on its
// own. Producers call emitNotice once; the two distribution points in
// ui/NoticeHost.tsx subscribe by slot and own all presentation decisions
// (deduplication, cap, dismissal, layering and avoiding the floating card).
export type NoticeTone = "error" | "note" | "offer";
export type NoticeSlot = "corner" | "composer";

export interface Notice {
  id: number;
  text: string;
  tone: NoticeTone;
  slot: NoticeSlot;
  action?: { label: string; run: () => void };
  source?: string;
}

export type NoticeInput = {
  text: string;
  tone?: NoticeTone;
  slot?: NoticeSlot;
  action?: { label: string; run: () => void };
  source?: string;
};

export const MAX_PER_SLOT: Readonly<Record<NoticeSlot, number>> = { corner: 3, composer: 3 };

let notices: readonly Notice[] = [];
let bySlot: Readonly<Record<NoticeSlot, readonly Notice[]>> = { corner: [], composer: [] };
let serial = 0;
const listeners = new Set<() => void>();

const sameBy = <T>(a: readonly T[], b: readonly T[], key: (x: T) => string | number) =>
  a.length === b.length && a.every((n, i) => key(n) === key(b[i]));

const publish = (next: readonly Notice[]) => {
  notices = next;
  const corner = next.filter((n) => n.slot === "corner");
  const composer = next.filter((n) => n.slot === "composer");
  // Keep a slot's snapshot reference when its own rows did not change, so
  // subscribers to the other slot do not re-render on every publish.
  bySlot = {
    corner: sameBy(bySlot.corner, corner, (n) => n.id) ? bySlot.corner : corner,
    composer: sameBy(bySlot.composer, composer, (n) => n.id) ? bySlot.composer : composer,
  };
  for (const listener of listeners) listener();
};

/** Adds a notice unless the same words are already showing in that slot. */
export function emitNotice(input: NoticeInput): number | null {
  const text = input.text.trim();
  if (!text) return null;
  const slot = input.slot ?? "corner";
  const tone = input.tone ?? "error";
  if (bySlot[slot].some((notice) => notice.text === text)) return null;
  const item: Notice = {
    id: ++serial,
    text,
    tone,
    slot,
    ...(input.action ? { action: input.action } : {}),
    ...(input.source ? { source: input.source } : {}),
  };
  const same = bySlot[slot];
  const next = same.length >= MAX_PER_SLOT[slot]
    ? [...notices.filter((n) => n.id !== same[0].id), item]
    : [...notices, item];
  publish(next);
  return item.id;
}

export function dismissNotice(id: number): void {
  publish(notices.filter((n) => n.id !== id));
}

export function clearNotices(slot?: NoticeSlot): void {
  publish(slot ? notices.filter((n) => n.slot !== slot) : []);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const subscribeNotices = subscribe;

export const readNotices = (): readonly Notice[] => notices;
export const readNoticesIn = (slot: NoticeSlot): readonly Notice[] => bySlot[slot];

export function useNotices(slot?: NoticeSlot): readonly Notice[] {
  return useSyncExternalStore(
    subscribe,
    () => (slot ? bySlot[slot] : notices),
    () => (slot ? bySlot[slot] : notices),
  );
}

// A notice that lives as long as its source (level-up prompt, context warning,
// runtime stall bar) registers a node instead of a one-shot message. Both kinds
// reach the same subscribers and the same distribution points.
export interface NoticeSource {
  id: string;
  slot: NoticeSlot;
  order: number;
  node: ReactNode;
}

let sources: readonly NoticeSource[] = [];
let sourcesBySlot: Readonly<Record<NoticeSlot, readonly NoticeSource[]>> = { corner: [], composer: [] };

const publishSources = (next: readonly NoticeSource[]) => {
  sources = next;
  const corner = next.filter((s) => s.slot === "corner").sort((a, b) => a.order - b.order);
  const composer = next.filter((s) => s.slot === "composer").sort((a, b) => a.order - b.order);
  sourcesBySlot = {
    corner: sameBy(sourcesBySlot.corner, corner, (s) => `${s.id}:${s.order}`) ? sourcesBySlot.corner : corner,
    composer: sameBy(sourcesBySlot.composer, composer, (s) => `${s.id}:${s.order}`) ? sourcesBySlot.composer : composer,
  };
  for (const listener of listeners) listener();
};

/** Registers a live notice node; returns a disposer that removes it. */
export function registerNoticeSource(source: NoticeSource): () => void {
  publishSources([...sources.filter((s) => s.id !== source.id), source]);
  return () => publishSources(sources.filter((s) => s.id !== source.id));
}

export const readNoticeSources = (slot: NoticeSlot): readonly NoticeSource[] => sourcesBySlot[slot];

export function useNoticeSources(slot: NoticeSlot): readonly NoticeSource[] {
  return useSyncExternalStore(subscribe, () => sourcesBySlot[slot], () => sourcesBySlot[slot]);
}
