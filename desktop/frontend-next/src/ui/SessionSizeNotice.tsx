import { useState } from "react";
import { t } from "../i18n";
import type { ContextBreakdown, SessionUsage } from "../port/port";
import { StudioIcon } from "./StudioIcon";

const SEEN_KEY = "reasonix:session-size-seen";

/** How many windows' worth of history the model has read for this session.
 *
 *  Every turn sends the whole of what was said before it again, so a
 *  conversation that has been read back many times over is one where each
 *  new turn carries all of it. The ledger counts what this session has
 *  sent in prompt tokens; the window says what one reading is worth, and
 *  the ratio is the number of readings. It needs no window of its own to
 *  mean anything. */
export function sessionReadings(usage: SessionUsage | undefined, ctx: ContextBreakdown | null): number {
  const window = ctx?.window ?? 0;
  const read = usage?.promptTokens ?? 0;
  if (!window || !read) return 0;
  return read / window;
}

/** What a session made the model read, and what it actually cost.
 *
 *  The prompt a turn sends is mostly a cache hit: the provider reuses the
 *  prefix it already holds, and only the uncached remainder is billed. The
 *  ledger counts both sides, so the nominal count says how long the
 *  conversation is while the billed count says what it cost. Reporting the
 *  nominal one alone made a cheap session look ruinous — fifty readings of
 *  which forty-nine were the cache doing its job. */
export interface SessionCost {
  /** Windows' worth of history the session sent, cached or not. */
  nominal: number;
  /** Windows' worth the provider actually had to compute. */
  billed: number;
  /** Share of the nominal total that came from the cache. */
  cachedShare: number;
  /** How much of the window one turn now occupies. */
  fill: number;
}

export function sessionCost(usage: SessionUsage | undefined, ctx: ContextBreakdown | null): SessionCost {
  const window = ctx?.window ?? 0;
  const sent = usage?.promptTokens ?? 0;
  const hit = usage?.cacheHit ?? 0;
  const miss = usage?.cacheMiss ?? 0;
  return {
    nominal: window && sent ? sent / window : 0,
    billed: window && miss ? miss / window : 0,
    cachedShare: sent ? hit / sent : 0,
    fill: window && ctx ? ctx.used / window : 0,
  };
}

// Four readings of the whole history is where a conversation stops being a
// short one. The kernel keeps folding it, so the fold bar shows the symptom and
// this says what it means. The advice is worth giving on a session that has
// grown long, on one that really cost, or on one that is nearly full — a
// conversation that is long and cheap and half empty is none of them.
const READINGS_BEFORE_ADVICE = 4;
const BILLED_BEFORE_ADVICE = 4;
const FILL_BEFORE_ADVICE = 0.7;

function seen(path: string): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === path;
  } catch {
    return false;
  }
}

function markSeen(path: string) {
  try {
    localStorage.setItem(SEEN_KEY, path);
  } catch {
    // A viewer convenience: without storage the note returns next launch.
  }
}

/** Says that a conversation has grown past what a turn should carry, and
 * that a new one would cost less. It says it once per session: a window
 * that keeps saying it is a window nobody reads. */
export function SessionSizeNotice({ usage, ctx, path }: {
  usage?: SessionUsage;
  ctx: ContextBreakdown | null;
  path?: string;
}) {
  // The dismissed path, not a flag: a flag would keep the notice away from
  // the next conversation too.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const cost = sessionCost(usage, ctx);
  const advice =
    cost.nominal >= READINGS_BEFORE_ADVICE ||
    cost.billed >= BILLED_BEFORE_ADVICE ||
    cost.fill >= FILL_BEFORE_ADVICE;
  if (dismissed === path || !path || seen(path) || !advice) return null;
  return (
    <div className="rtbar" data-lvl="warn" role="status">
      <StudioIcon name="warning" />
      <span className="t">{t("session.this_conversation_has_grown_long")}</span>
      <span className="why">{t("session.nominal_readings_n", { n: Math.round(cost.nominal) })}</span>
      <span className="why">{t("session.billed_readings_n_pct", {
        n: cost.billed >= 1 ? Math.round(cost.billed) : Math.round(cost.billed * 100) / 100,
        pct: Math.round(cost.cachedShare * 100),
      })}</span>
      <span className="why">{t("session.each_turn_reads_that_history_again")}</span>
      <button data-action="session.size-advice-dismiss" onClick={() => { markSeen(path ?? ""); setDismissed(path ?? ""); }}>{t("common.got_it")}</button>
    </div>
  );
}
