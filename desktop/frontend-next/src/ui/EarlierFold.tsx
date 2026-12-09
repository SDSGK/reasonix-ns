import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t } from "../i18n";
import type { Item } from "../state/session";
import { compactionFold } from "./compactionfold";
import { useShown } from "./shown";
import { StudioIcon } from "./StudioIcon";

/** What the transcript shows once earlier compactions fold what they replaced,
 *  and the divider line that opens and closes that fold. */
export function useEarlierFold(every: Item[]): { items: Item[]; bar: ReactNode } {
  const [unfolded, setUnfolded] = useState(false);
  const earlier = useMemo(() => compactionFold(every), [every]);
  // Nothing is folded yet, so the tail is the whole transcript: copying it
  // every frame cost one array of every item per streamed delta.
  const items = useMemo(
    () => (unfolded || earlier.cut === 0 ? every : every.slice(earlier.cut)),
    [every, earlier.cut, unfolded],
  );
  // A pane left expanded and come back to is the slow case — the reader pays
  // for the whole history to be looked at again, so coming back folds it.
  const shown = useShown();
  const wasShown = useRef(shown);
  useEffect(() => {
    if (shown && !wasShown.current) setUnfolded(false);
    wasShown.current = shown;
  }, [shown]);
  const bar = earlier.cut > 0 && (
    <button type="button" className="fold-earlier" data-action="transcript.unfold-compacted" aria-expanded={unfolded} onClick={() => setUnfolded((on) => !on)}>
      <i aria-hidden="true" />
      <StudioIcon name="down" />
      <span>{t("chat.n_earlier_messages_folded", { n: earlier.folded })}</span>
      <b>{t(unfolded ? "chat.hide_the_folded_content" : "chat.show_the_folded_content")}</b>
      <i aria-hidden="true" />
    </button>
  );
  return { items, bar };
}
