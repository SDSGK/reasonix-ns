import { useCallback } from "react";
import { usePaneView, type PaneView } from "../state/paneview";
import { swapping } from "./swap";

// Whether the workbench is open is a fact about a window (a pane), not about the
// Studio window as a whole. The window used to hold one boolean and hand it to
// whichever pane was active, so opening the workbench in A and switching to B
// opened B's workbench too. These helpers keep that fact keyed by pane id.
export type WorkbenchOpen = Readonly<Record<string, boolean>>;

export function workbenchIsOpen(state: WorkbenchOpen, id: string): boolean {
  return state[id] === true;
}

export function withWorkbenchOpen(state: WorkbenchOpen, id: string, open: boolean): WorkbenchOpen {
  return (state[id] ?? false) === open ? state : { ...state, [id]: open };
}

/** Every route into a view goes through here, so the nav never grows a motion
 *  language of its own: it says which view, and this says how a pane changes
 *  from one to another. The workbench sits beside the conversation rather than
 *  over it, so picking it opens the dock the globe does. */
export function useShowView(id: string, onManualBrowser?: (on: boolean) => void): [PaneView, (to: PaneView) => void] {
  const [tab, setTab] = usePaneView(id);
  const showView = useCallback(
    (to: PaneView) => {
      if (to === "browser") {
        onManualBrowser?.(true);
        swapping(() => setTab("flow"), "tab");
        return;
      }
      if (to === "flow") onManualBrowser?.(false);
      swapping(() => setTab(to), "tab");
    },
    [onManualBrowser, setTab],
  );
  return [tab, showView];
}
