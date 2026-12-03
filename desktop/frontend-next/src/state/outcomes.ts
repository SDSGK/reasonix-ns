import { useSyncExternalStore } from "react";
import { sessionKey } from "./newAnswers";
import type { TreeSession } from "../port/hub";

/** What a session row's dot says. */
export type DotTone = "running" | "completed" | "failed" | "awaiting" | "unread";

/** The tone each kernel outcome paints the dot with. A turn the person
 *  stopped themselves paints nothing: they know they stopped it. */
const TONE_OF: Record<string, DotTone | undefined> = {
  completed: "completed",
  failed: "failed",
  awaiting: "awaiting",
};

// Which outcomes the person has looked at, per conversation.
//
// The kernel is the authority: it writes the outcome, the moment it
// happened, and the moment they last looked into the session's sidecar, and
// every window reads that same record. This is the window's copy of the same
// fact, so a click clears the dot at once instead of waiting for the next
// tree read, and so the other windows of the app clear it too.
const KEY = "rx-seen-outcomes";

/** session key -> the outcome stamp the person has already looked at. */
let seen = load();
let version = 0;
const listeners = new Set<() => void>();

function load(): Map<string, number> {
  const out = new Map<string, number>();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      for (const [key, at] of Object.entries(JSON.parse(raw) as Record<string, number>)) out.set(key, at);
    }
  } catch {
    /* nothing to restore: every outcome reads as unseen */
  }
  return out;
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(seen)));
  } catch {
    /* this window only; the kernel still has the truth */
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  const storage = (event: StorageEvent) => {
    if (event.key !== KEY && event.key !== null) return;
    seen = load();
    version++;
    listeners.forEach((f) => f());
  };
  window.addEventListener("storage", storage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", storage);
  };
}

/** outcomeSeen records that the person has looked at one outcome. The stamp
 *  of that outcome is kept with it, so a later outcome asks again. */
export function outcomeSeen(key: string, at: number): void {
  if (!key) return;
  const when = at || Date.now();
  if (seen.get(key) === when) return;
  seen.set(key, when);
  version++;
  persist();
  listeners.forEach((fn) => fn());
}

/** outcomeSeenAt is the stamp of the outcome this window has looked at. */
export function outcomeSeenAt(key: string): number | undefined {
  return seen.get(key);
}

/** outcomeUnseen says the outcome still wants the dot: the kernel says the
 *  person has not looked at it since, and this window has not looked at it
 *  either. A later outcome has a later stamp, so it asks again. */
export function outcomeUnseen(key: string, outcomeAt: number | undefined, kernelUnread: boolean | undefined): boolean {
  if (!kernelUnread) return false;
  if (outcomeAt === undefined) return true;
  const was = seen.get(key);
  return was === undefined || was < outcomeAt;
}

/** sessionDot is what one row's dot says.
 *
 *  A run in motion outranks the outcome it is replacing: the row is busy now,
 *  and a green dot from the turn before it would be a lie. Otherwise the
 *  kernel's outcome says what happened — it knows whether a turn failed or is
 *  waiting on the person, which the run state alone cannot say — and it is
 *  shown only while nobody has looked at it yet. */
export function sessionDot(session: TreeSession, run: string | undefined, host?: string): DotTone | undefined {
  if (run === "running") return "running";
  const key = sessionKey(host, session.path);
  if (outcomeUnseen(key, session.outcomeAt, session.outcomeUnread)) {
    const tone = TONE_OF[session.outcome ?? ""];
    if (tone) return tone;
  }
  if (session.unread) return "unread";
  // A window that is blocked on the person says so even when the kernel has
  // not recorded an outcome yet.
  if (run === "halt") return "awaiting";
  return undefined;
}

/** useOutcomesVersion tells a component that the person looked at something
 *  elsewhere, so it draws what the store says now. */
export function useOutcomesVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
}
