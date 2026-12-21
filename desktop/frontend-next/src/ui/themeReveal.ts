import { flushSync } from "react-dom";

// The light/dark switch is a reveal, not a tint: the new theme grows out of
// the point the person clicked as a circle, the way Element Plus does it. A
// View Transition captures the whole page before and after `apply` mutates the
// DOM; the new snapshot is then clipped to a circle that opens from the click.
//
// Everything the browser needs is here so the module can be reasoned about —
// and unit tested — without a real renderer. `apply` must mutate the DOM
// synchronously (that is why callers wrap React state updates in flushSync).

/** Where the last pointer went down, in viewport coordinates. The theme
 *  toggle has no event of its own at the paint layer, so the most recent click
 *  is the best available origin. Fresh enough clicks win; a stale one (the
 *  scheme moved on its own, e.g. the OS or the schedule) falls back to centre. */
let lastOrigin: { x: number; y: number; at: number } | null = null;
const FRESH_MS = 1500;

/** Remember a pointer position for the next reveal. Called from a passive
 *  pointerdown listener so it never delays the click it is observing. */
export function notePointer(x: number, y: number): void {
  lastOrigin = { x, y, at: Date.now() };
}

/** Clear the remembered origin (tests, and after a reveal consumes it). */
export function forgetPointer(): void {
  lastOrigin = null;
}

/** The circle's centre and the radius that covers the whole viewport. */
export interface RevealGeometry {
  x: number;
  y: number;
  radius: number;
}

/** Pure geometry: the circle has to reach the farthest corner from the centre.
 *  Viewport sizes are passed in so this is testable without a DOM. */
export function revealGeometry(
  x: number, y: number, width: number, height: number,
): RevealGeometry {
  const radius = Math.max(
    Math.hypot(x, y),
    Math.hypot(width - x, y),
    Math.hypot(x, height - y),
    Math.hypot(width - x, height - y),
  );
  return { x, y, radius };
}

/** Resolve the origin to use now. A recent click supplies it; otherwise the
 *  viewport centre, so an automatic switch still reveals from somewhere sane. */
export function currentOrigin(width: number, height: number, now = Date.now()): { x: number; y: number } {
  if (lastOrigin && now - lastOrigin.at <= FRESH_MS) {
    return { x: lastOrigin.x, y: lastOrigin.y };
  }
  return { x: width / 2, y: height / 2 };
}

export interface RevealSupport {
  startViewTransition?: (apply: () => void) => { ready: Promise<void>; finished: Promise<void> };
  reduced: boolean;
}

/** Whether a reveal can run here. Kept separate so the decision is testable. */
export function canReveal(doc: RevealSupport): boolean {
  return typeof doc.startViewTransition === "function" && !doc.reduced;
}

/** The two clip-path keyframes WAAPI animates on ::view-transition-new(root). */
export function revealFrames(g: RevealGeometry): { clipPath: [string, string] } {
  return {
    clipPath: [
      `circle(0px at ${g.x}px ${g.y}px)`,
      `circle(${g.radius}px at ${g.x}px ${g.y}px)`,
    ],
  };
}

/** The pseudo-element the circle animation targets. */
export const REVEAL_PSEUDO = "::view-transition-new(root)";

/** The attribute on the root that scopes the reveal CSS to this one switch. */
export const REVEAL_MARK = "data-theme-reveal";

/** Duration of the circle, in ms. Matches --theme-reveal in theme-transition.css. */
export const REVEAL_MS = 520;

/** Run the scheme change as a circular reveal.
 *  Returns true if a View Transition ran, false if `apply` was called directly
 *  (unsupported browser or reduced effects). The mark is present only while
 *  the animation runs, so no transition CSS leaks into ordinary repaints. */
export function revealScheme(
  apply: () => void,
  doc: RevealSupport,
  geometry: () => RevealGeometry,
  animate?: (frames: { clipPath: [string, string] }, options: object) => { finished: Promise<unknown> },
): boolean {
  if (!canReveal(doc)) { apply(); return false; }
  const root = document.documentElement;
  const g = geometry();
  root.dataset.themeReveal = "";
  // flushSync inside the callback is what makes the DOM change visible to the
  // snapshot the browser takes before running the animation.
  const vt = doc.startViewTransition!(() => flushSync(apply));
  vt.ready.then(() => {
    const frames = revealFrames(g);
    const anim = animate?.(frames, {
      duration: REVEAL_MS,
      easing: "cubic-bezier(.4, 0, .2, 1)",
      pseudoElement: REVEAL_PSEUDO,
    });
    anim?.finished.catch(() => {});
  }).catch(() => {});
  vt.finished.finally(() => { delete root.dataset.themeReveal; });
  return true;
}
