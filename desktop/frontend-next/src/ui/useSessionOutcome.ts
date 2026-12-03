import { useCallback } from "react";
import type { HubPort, TreeSession } from "../port/hub";
import { outcomeSeen, sessionDot, useOutcomesVersion, type DotTone } from "../state/outcomes";
import { sessionKey } from "../state/newAnswers";

// The dot beside a conversation says how its last turn ended.
//
// The store says which outcomes have been looked at; a change in another
// window redraws the dots here too.
export interface SessionOutcome {
  /** The dot a conversation's row carries. */
  dot: (session: TreeSession, run: string | undefined) => DotTone | undefined;
  /** Records that the person looked at this conversation: the dot goes now,
   *  and the kernel's own mark makes it stay gone in the other windows too. */
  markSeen: (session: TreeSession) => void;
}

export function useSessionOutcome(hub: HubPort): SessionOutcome {
  useOutcomesVersion();

  const markSeen = useCallback((session: TreeSession) => {
    const key = sessionKey(undefined, session.path);
    outcomeSeen(key, session.outcomeAt ?? Date.now());
    if (!session.outcomeUnread) return;
    void hub.markSessionRead(session.path).catch(() => {});
  }, [hub]);

  const dot = useCallback(
    (session: TreeSession, run: string | undefined) => sessionDot(session, run),
    [],
  );

  return { dot, markSeen };
}
