import { useCallback, useEffect, useRef, type RefObject } from "react";
import { useShown } from "./shown";

/** One observer for every mounted block, not one per block: hundreds of
 *  separate observers did not reliably report a block leaving, and each one is
 *  per-frame work of its own. */
export function useBlockLens(scroll: RefObject<HTMLDivElement | null>, off: boolean) {
  const watchers = useRef(new Map<Element, (near: boolean) => void>());
  const lens = useRef<IntersectionObserver | null>(null);
  const shown = useShown();
  // Neither a hidden root nor a pane the browser has stopped drawing
  // intersects anything, so the observer would report every block as far away
  // and the transcript would unmount; both states come back without a rebuild.
  useEffect(() => {
    const root = scroll.current;
    if (!root || off || !shown) return;
    // Two screens of margin: a block is mounted well before it can be scrolled
    // to, so reaching it never waits on a render.
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) watchers.current.get(e.target)?.(e.isIntersecting);
      },
      { root, rootMargin: "200% 0px" },
    );
    lens.current = obs;
    for (const el of watchers.current.keys()) obs.observe(el);
    return () => {
      obs.disconnect();
      lens.current = null;
    };
  }, [scroll, off, shown]);

  // Stable, so a block subscribes once for its lifetime.
  return useCallback((el: Element, cb: (near: boolean) => void) => {
    watchers.current.set(el, cb);
    lens.current?.observe(el);
    return () => {
      watchers.current.delete(el);
      lens.current?.unobserve(el);
    };
  }, []);
}