import { useSyncExternalStore } from "react";

// The side conversation's panel: the switch that opens it lives in the
// window's title bar, and the panel itself is drawn by the pane that owns
// the conversation. The window holds the switch's position so that neither
// side reaches across: the chrome says which pane's panel stands open, and
// the pane reads it for its own.
//
// A panel left open in one session does not greet the next: the position is
// filed under the pane's own scope, the way the delegate rail's is.
const open = new Set<string>();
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

/** setSidePanelOpen opens or closes a pane's side panel. */
export function setSidePanelOpen(scope: string, isOpen: boolean): void {
  if (isOpen === open.has(scope)) return;
  if (isOpen) open.add(scope);
  else open.delete(scope);
  publish();
}

// A request for the panel's question box to take the focus when the panel
// stands up. The panel is not there yet when the request is made, so the
// request waits here and is taken by the panel that opens next.
let focusWanted = false;

/** requestSideFocus asks for the side panel's question box to take the focus
 *  once the panel is standing. */
export function requestSideFocus(): void {
  focusWanted = true;
}

/** takeSideFocus takes the pending focus request, if there is one. */
export function takeSideFocus(): boolean {
  const wanted = focusWanted;
  focusWanted = false;
  return wanted;
}

/** toggleSidePanel opens a pane's side panel, or closes it if it is open. */
export function toggleSidePanel(scope: string): void {
  setSidePanelOpen(scope, !open.has(scope));
}

/** useSidePanelOpen reads whether a pane's side panel is open. */
export function useSidePanelOpen(scope: string): boolean {
  return useSyncExternalStore(subscribe, () => open.has(scope), () => open.has(scope));
}

/** focusSideEntry hands the focus back to the switch that opened the panel,
 *  so closing it leaves the keyboard where it started. The switch is in the
 *  title bar and the panel is in the pane, so one of them has to look the
 *  other up.
 *
 *  A narrow title bar gathers its switches into the more tray, so the switch
 *  that opened the panel may be out of sight when the panel closes: the focus
 *  has to land on something the reader can see, which is the tray's own
 *  switch in that case. */
export function focusSideEntry(): void {
  const entry = document.querySelector<HTMLElement>('[data-action="side.toggle"]');
  if (entry) {
    entry.focus();
    // The switch may have been gathered into the more tray and gone out of
    // sight: focusing it then leaves the focus nowhere, so it goes to the
    // tray's own switch instead.
    if (document.activeElement === entry) return;
  }
  document.querySelector<HTMLElement>('.chrome .r-more')?.focus();
}
