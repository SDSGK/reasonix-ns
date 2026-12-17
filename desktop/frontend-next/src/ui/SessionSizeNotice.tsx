import { useState } from "react";
import { t } from "../i18n";
import type { ContextBreakdown, SessionUsage } from "../port/port";
import { StudioIcon } from "./StudioIcon";
import { DismissProgress, useAutoDismiss } from "./useAutoDismiss";

const SEEN_KEY = "reasonix:session-size-seen";

/** The source whose tokens are this conversation's own history. A sub-agent's
 *  prompt is work done on the parent's behalf, not a longer window: counting
 *  it against the window says a 54k-token conversation with six sub-agents had
 *  sent five windows of history, which it had not. */
const OWN = "executor";

/** The part of a session's usage that belongs to its own conversation. */
function own(usage: SessionUsage | undefined) {
  if (!usage) return { promptTokens: 0, cacheHit: 0, cacheMiss: 0, other: 0 };
  // Older kernels send no source split; the totals are then all there is.
  if (!usage.sources?.length) {
    return { promptTokens: usage.promptTokens, cacheHit: usage.cacheHit, cacheMiss: usage.cacheMiss, other: 0 };
  }
  let promptTokens = 0, cacheHit = 0, cacheMiss = 0;
  for (const s of usage.sources) {
    if (s.source !== OWN) continue;
    promptTokens += s.promptTokens;
    cacheHit += s.cacheHit;
    cacheMiss += s.cacheMiss;
  }
  return { promptTokens, cacheHit, cacheMiss, other: Math.max(0, usage.promptTokens - promptTokens) };
}

/** How many windows' worth of history the model has read for this session.
 *
 *  Every turn sends the whole of what was said before it again, so a
 *  conversation that has been read back many times over is one where each
 *  new turn carries all of it. The numerator is what this conversation sent
 *  and the denominator is its own window, so the ratio is the number of
 *  readings. */
export function sessionReadings(usage: SessionUsage | undefined, ctx: ContextBreakdown | null): number {
  const window = ctx?.window ?? 0;
  const read = own(usage).promptTokens;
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
 *  which forty-nine were the cache doing its job.
 *
 *  Everything here is the conversation's own: a sub-agent's readings are its
 *  own work, reported separately as `elsewhere`. */
export interface SessionCost {
  /** Windows' worth of history this conversation sent, cached or not. */
  nominal: number;
  /** Windows' worth the provider actually had to compute. */
  billed: number;
  /** Share of the nominal total that came from the cache. */
  cachedShare: number;
  /** How much of the window one turn now occupies. */
  fill: number;
  /** Windows' worth spent by everything that is not this conversation —
   *  sub-agents, the planner, compaction. Not a longer window. */
  elsewhere: number;
}

export function sessionCost(usage: SessionUsage | undefined, ctx: ContextBreakdown | null): SessionCost {
  const window = ctx?.window ?? 0;
  const mine = own(usage);
  return {
    nominal: window && mine.promptTokens ? mine.promptTokens / window : 0,
    billed: window && mine.cacheMiss ? mine.cacheMiss / window : 0,
    cachedShare: mine.promptTokens ? mine.cacheHit / mine.promptTokens : 0,
    fill: window && ctx ? ctx.used / window : 0,
    elsewhere: window && mine.other ? mine.other / window : 0,
  };
}

/** Which of three things is worth saying, and saying nothing is a fourth.
 *
 *  A conversation can be long without being expensive: if nearly all of it is
 *  a cache hit, a new one saves very little and what the reader actually gets
 *  is speed. Telling them it "would cost less" there is untrue, and the
 *  advice stops being read. */
export type Advice = "none" | "expensive" | "slow" | "full";

const READINGS_BEFORE_ADVICE = 4;
const FILL_BEFORE_ADVICE = 0.7;
/** One window's worth of computed prompt is where a conversation stops being
 *  cheap to re-read: below it, the cache is doing the work and a new session
 *  buys speed, not savings. */
const BILLED_FOR_EXPENSIVE = 1;

/** adviceFor picks the one thing to say about a conversation's size.
 *
 *  - `full`: the window is nearly used, whatever it cost to get there.
 *  - `expensive`: the provider really did compute this much — a new
 *    conversation saves money.
 *  - `slow`: long, but almost free to re-read. A new conversation is faster;
 *    it is not cheaper.
 *  - `none`: short and cheap says nothing worth a bar. */
export function adviceFor(cost: SessionCost): Advice {
  if (cost.fill >= FILL_BEFORE_ADVICE) return "full";
  if (cost.nominal < READINGS_BEFORE_ADVICE) return "none";
  return cost.billed >= BILLED_FOR_EXPENSIVE ? "expensive" : "slow";
}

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

/** Says what a conversation has grown into, and what a new one would give.
 *  It says it once per session: a window that keeps saying it is a window
 *  nobody reads. */
export function SessionSizeNotice({ usage, ctx, path }: {
  usage?: SessionUsage;
  ctx: ContextBreakdown | null;
  path?: string;
}) {
  // The dismissed path, not a flag: a flag would keep the notice away from
  // the next conversation too.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const cost = sessionCost(usage, ctx);
  const advice = adviceFor(cost);
  const showing = dismissed !== path && !!path && !seen(path) && advice !== "none";
  const dismiss = () => { markSeen(path ?? ""); setDismissed(path ?? ""); };
  // A notice that only says something clears itself; pressing 知道了 does the
  // same mark, so a reader who does press it and one who does not end alike.
  useAutoDismiss(showing, dismiss);
  if (!showing) return null;
  const readings = Math.round(cost.nominal) || 1;
  return (
    <div className="rtbar" data-lvl="warn" role="status">
      <StudioIcon name="warning" />
      <span className="t">{t("session.this_conversation_has_grown_long")}</span>
      {/* The number that decides the advice comes first; the rest are
          evidence for it. */}
      <span className="why">{t("session.nominal_readings_n", { n: readings })}</span>
      {advice !== "slow" && (
        <span className="why">{t("session.billed_readings_n_pct", {
          n: cost.billed >= 1 ? Math.round(cost.billed) : Math.round(cost.billed * 100) / 100,
          pct: Math.round(cost.cachedShare * 100),
        })}</span>
      )}
      <span className="why">{t("session.context_filled_pct", { pct: Math.round(cost.fill * 100) })}</span>
      {cost.elsewhere >= 0.5 && (
        <span className="why">{t("session.subagents_spent_n_windows", { n: Math.round(cost.elsewhere * 10) / 10 })}</span>
      )}
      <span className="why">
        {advice === "expensive"
          ? t("session.each_turn_reads_that_history_again")
          : advice === "full"
            ? t("session.the_window_is_nearly_full")
            : t("session.long_but_cheap_to_reread")}
      </span>
      <button data-action="session.size-advice-dismiss" onClick={dismiss}>{t("common.got_it")}</button>
      <DismissProgress />
    </div>
  );
}