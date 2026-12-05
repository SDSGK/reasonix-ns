import { useCallback, useEffect, useMemo, useRef } from "react";
import type { AgentPort } from "../port/port";
import { useSideSession, type SideSession } from "./sidesession";
import { focusSideEntry, requestSideFocus, setSidePanelOpen, useSidePanelOpen } from "./sideOpen";

// The side conversation a pane carries: the record it keeps, where its panel
// stands, and the rules that tie the two together.
//
// The record belongs to this pane, not to the panel that shows it: closing the
// panel hides it and keeps the record, the way a chat tab keeps what was said
// in it. Only the pane going away ends the conversation.
//
// Whether the panel stands open is the window's to say: its switch sits in the
// title bar, above the pane. The record is this pane's either way.
export interface PaneSide {
  /** The conversation this pane keeps. */
  session: SideSession;
  /** Whether the panel stands open. */
  open: boolean;
  /** The scope the panel's position is filed under. */
  scope: string;
  /** Quotes a passage into the conversation and opens the panel for it. */
  quote: (text: string) => void;
  /** Opens the panel, so a question can be looked into beside the answer. */
  show: () => void;
  /** Closes the panel, as the panel's own switch does. */
  close: () => void;
}

export function usePaneSide(
  port: AgentPort,
  paneId: string,
  root: string,
  sessionPath: string,
  statusSessionPath: string | undefined,
  tab: string,
): PaneSide {
  const session = useSideSession(port);
  const open = useSidePanelOpen(paneId);
  const scope = useMemo(
    () => `${root}|${sessionPath || statusSessionPath || ""}`,
    [root, sessionPath, statusSessionPath],
  );

  // Closing the panel leaves the focus nowhere: the button that opened it is
  // in the title bar, and the panel was in the pane.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) {
      const at = document.activeElement;
      if (!at || at === document.body) focusSideEntry();
    }
    wasOpen.current = open;
  }, [open]);

  // The panel belongs to the conversation. Over the workbench it would cover
  // the files, so the view that hides the conversation closes the panel too —
  // the record stays either way.
  useEffect(() => {
    if (tab !== "flow") setSidePanelOpen(paneId, false);
  }, [tab, paneId]);

  const quote = useCallback((text: string) => {
    session.quote(text);
    setSidePanelOpen(paneId, true);
  }, [session, paneId]);
  // Opening the panel from inside the conversation — the ask card's own
  // button — leaves the question box waiting for what to ask it.
  //
  // It is memoised because it travels down to every card of the transcript:
  // a new function on every render would undo the rows' own memo and make a
  // long conversation re-render all of it for nothing.
  const show = useCallback(() => {
    setSidePanelOpen(paneId, true);
    requestSideFocus();
  }, [paneId]);
  const close = useCallback(() => setSidePanelOpen(paneId, false), [paneId]);

  return { session, open, scope, quote, show, close };
}
