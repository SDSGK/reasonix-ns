import { useEffect, useRef } from "react";
import "./autodismiss.css";

/** The time a notice that only tells the reader something stays before it
 *  clears itself. Ten seconds is long enough to read a line or two and short
 *  enough that a notice never sits in the corner demanding a click. */
export const NOTICE_LIFETIME_MS = 10_000;

// A "got it" notice is a message, not a question: reading it is the whole
// response it needs. Calling its dismiss on a timer gives the reader the same
// outcome as pressing the button — the component runs its own dismiss, so a
// "seen" mark or an acknowledgement is written exactly as it would be by hand.
//
// The callback is held in a ref so a new render with a fresh closure does not
// restart the clock. `active` is what starts and stops it: when a component
// stops showing the notice (path changed, item consumed) the timer goes away.
export function useAutoDismiss(active: boolean, dismiss: () => void, ms: number = NOTICE_LIFETIME_MS): void {
  const latest = useRef(dismiss);
  latest.current = dismiss;
  useEffect(() => {
    if (!active) return;
    const id = setTimeout(() => latest.current(), ms);
    return () => clearTimeout(id);
  }, [active, ms]);
}

/** The visible half of the countdown: a bar across the full width of the
 *  notice that shrinks from all of it to none over the same lifetime as the
 *  timer above. It is mounted in the same render as the hook, so the bar and
 *  the dismissal start together and finish together. Purely visual — the hook
 *  owns the actual dismissal, so reduced motion or a dropped animation frame
 *  can never leave a notice stuck on screen. */
export function DismissProgress({ ms = NOTICE_LIFETIME_MS }: { ms?: number }) {
  return <span className="dismiss-progress" aria-hidden="true" style={{ animationDuration: `${ms}ms` }} />;
}
