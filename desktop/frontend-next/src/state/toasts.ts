// Compatibility surface for the corner notices. Every producer and reader
// now goes through the single subscription-backed centre in notices.ts; these
// helpers only pin the corner slot so older call sites keep working unchanged.
import {
  clearNotices,
  dismissNotice,
  emitNotice,
  MAX_PER_SLOT,
  readNoticesIn,
  useNotices,
  type Notice,
} from "./notices";

export type Toast = Notice;
export const MAX_TOASTS = MAX_PER_SLOT.corner;

export function pushToast(text: string): void {
  emitNotice({ text, tone: "error", slot: "corner" });
}

/** A note about something the window did by itself: no report button, never takes focus. */
export function pushNote(text: string): void {
  emitNotice({ text, tone: "note", slot: "corner" });
}

/** A note with one button that does what the note offers. */
export function pushOffer(text: string, action: { label: string; run: () => void }): void {
  emitNotice({ text, tone: "note", slot: "corner", action });
}

export const dismissToast = dismissNotice;
export const clearToasts = () => clearNotices("corner");
export const readToasts = (): readonly Toast[] => readNoticesIn("corner");
export const useToasts = (): readonly Toast[] => useNotices("corner");
