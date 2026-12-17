import { t } from "../../i18n";
import { clock, elapsed } from "../../i18n/format";
import { StudioIcon } from "../StudioIcon";

/** The turn's close: a tick and how long it ran, at the right edge under the
 *  reply. A turn that waited on a person or a job shows running time and wait
 *  separately — one total hides where the time went. Hover gives both figures
 *  and the total; without a wait the old wording and started-at hover remain. */
export function WorkedLine({ ms, startedAt, waitedMs }: { ms: number; startedAt?: number; waitedMs?: number }) {
  const wait = waitedMs && waitedMs > 0 ? Math.min(waitedMs, ms) : 0;
  const run = ms - wait;
  const title = wait > 0
    ? t("chat.run_and_wait_detail", { run: elapsed(run), wait: elapsed(wait), total: elapsed(ms) })
    : startedAt ? t("chat.started_at_t", { at: clock(startedAt) }) : undefined;
  return (
    <div className="rc" data-worked="">
      <div className="rc-ok" title={title}>
        <StudioIcon name="check" className="rc-tick" />
        <span className="rc-t">{wait > 0
          ? t("chat.run_with_wait", { run: elapsed(run), wait: elapsed(wait) })
          : t("chat.done_in_t", { t: elapsed(ms) })}</span>
      </div>
    </div>
  );
}
