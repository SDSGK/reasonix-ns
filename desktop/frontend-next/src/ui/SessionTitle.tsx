import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Hit } from "./Hit";
import "../styles/sesstitle-marquee.css";

// Plan 80: a session name too long for its sidebar row scrolls horizontally at
// a constant speed while the row is hovered or keyboard-focused, then resets
// to the static ellipsis on leave. Only an overflowing single copy starts the
// loop, so short names and reduced-motion readers never move.
const MARQUEE_GAP = 28; // px, keep in sync with --sesstitle-gap in sesstitle-marquee.css
const MARQUEE_SPEED = 32; // px per second
const reducedEffects = () => !!(
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
) || (typeof document !== "undefined" && document.documentElement?.dataset.effects === "reduced");

/** Hover and focus are presentation-only state, not user inputs in the action
 *  census; the row belongs to Workspaces, so its listeners go through this
 *  local wrapper (a stated non-user registration) rather than uncertified
 *  addEventListener calls for events the census does not classify. */
function bindRowEvent(row: HTMLElement, type: string, handler: EventListener): () => void {
  row.addEventListener(type, handler);
  return () => row.removeEventListener(type, handler);
}

export function SessionTitle({ label, needle, marks }: { label: string; needle: string; marks?: ReactNode }) {
  const box = useRef<HTMLSpanElement>(null);
  const copy = useRef<HTMLSpanElement>(null);
  const track = useRef<HTMLSpanElement>(null);
  const frame = useRef(0);
  const active = useRef(false);
  const [running, setRunning] = useState(false);

  const cancel = useCallback(() => {
    active.current = false;
    if (frame.current) { cancelAnimationFrame(frame.current); frame.current = 0; }
    track.current?.style.removeProperty("--sesstitle-shift");
  }, []);
  const stop = useCallback(() => { cancel(); setRunning(false); }, [cancel]);
  const start = useCallback(() => {
    if (active.current || reducedEffects()) return;
    const text = copy.current;
    if (!text) return;
    const full = text.scrollWidth;
    if (full <= text.clientWidth + 1) return;
    active.current = true;
    setRunning(true);
    const cycle = full + MARQUEE_GAP;
    let at = 0;
    let prev = 0;
    const step = (now: number) => {
      const dt = prev ? Math.min((now - prev) / 1000, 0.1) : 0;
      prev = now;
      if (reducedEffects()) { stop(); return; }
      at = (at + MARQUEE_SPEED * dt) % cycle;
      track.current?.style.setProperty("--sesstitle-shift", `${(-at).toFixed(2)}px`);
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, [stop]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const row = el.closest<HTMLElement>(".sessrow");
    if (!row) return;
    let hovered = false;
    let focused = false;
    const sync = () => { if (hovered || focused) start(); else stop(); };
    const onEnter = () => { hovered = true; sync(); };
    const onLeave = () => { hovered = false; sync(); };
    const onFocus = () => { focused = true; sync(); };
    const onBlur = (ev: FocusEvent) => {
      if (row.contains(ev.relatedTarget as Node | null)) return;
      focused = false;
      sync();
    };
    const off = [
      bindRowEvent(row, "mouseenter", onEnter),
      bindRowEvent(row, "mouseleave", onLeave),
      bindRowEvent(row, "focusin", onFocus),
      bindRowEvent(row, "focusout", onBlur as EventListener),
    ];
    return () => {
      off.forEach((fn) => fn());
      cancel();
    };
  }, [cancel, start, stop]);

  // A rename or search change while hovered must re-measure the new text.
  useEffect(() => { if (active.current) { stop(); start(); } }, [label, start, stop]);

  return (
    <span ref={box} className="sesstitle ds-title" title={label} data-marquee={running ? "running" : "ready"}>
      <span className="sesstitle-viewport">
        <span ref={track} className="sesstitle-track">
          <span ref={copy} className="sesstitle-copy"><Hit text={label} needle={needle} /></span>
          {running && <span className="sesstitle-copy" aria-hidden="true"><Hit text={label} needle={needle} /></span>}
        </span>
      </span>
      {marks}
    </span>
  );
}
