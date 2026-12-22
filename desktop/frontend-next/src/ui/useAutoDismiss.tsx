import { useEffect, useRef, useState } from "react";
import "./autodismiss.css";

/** The time a notice that only tells the reader something stays before it
 *  clears itself. Ten seconds is long enough to read a line or two and short
 *  enough that a notice never sits in the corner demanding a click. */
export const NOTICE_LIFETIME_MS = 10_000;

// A failure stays longer than a plain note: it carries a "report this problem"
// way out that needs time to notice and click. Twice the note lifetime is long
// enough to read and act, short enough that a failure never parks in the corner
// forever. The visible countdown uses the same number, so bar and timer agree.
export const ERROR_LIFETIME_MS = 20_000;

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

/** Whole seconds left before the notice clears, ticking once a second. The
 *  deadline is set when the notice mounts, so a re-render never restarts it;
 *  the countdown is a reading of that deadline, not a counter of its own. */
export function useDismissSeconds(active: boolean, ms: number = NOTICE_LIFETIME_MS): number {
  const [now, setNow] = useState(() => Date.now());
  const until = useRef(0);
  useEffect(() => {
    if (!active) return;
    until.current = Date.now() + ms;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active, ms]);
  if (!active || until.current === 0) return Math.ceil(ms / 1000);
  return Math.max(0, Math.ceil((until.current - now) / 1000));
}
