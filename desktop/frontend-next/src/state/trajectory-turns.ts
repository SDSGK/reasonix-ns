import type { Span, TrajRow } from "./trajectory";

export type TurnBucket = "model" | "tool" | "recovery" | "system";

export interface TurnGroup {
  // The kernel's authoredTurn, or the turn carried forward when a frame had no
  // stamp of its own. Turns with no recorded instruction still get a group.
  turn: number;
  question: string;
  rows: TrajRow[];
  durations: Record<TurnBucket, number>;
  startedAt: number;
  endedAt: number;
}

export const TURN_BUCKETS: TurnBucket[] = ["model", "tool", "recovery", "system"];

const text = (spans: Span[]): string => spans.map((s) => ("b" in s ? s.b : "n" in s ? s.n : s.t)).join("");

/** The same classification the view uses for colours and totals lives here so
 *  a turn's four durations cannot drift from the global ones. */
export function bucketOf(row: TrajRow): TurnBucket {
  if (row.kind === "model_round") return "model";
  if (row.kind === "protocol_recovery" && /retry|discard|fail|error|recover/i.test(text(row.payload))) return "recovery";
  if (row.tool) return "tool";
  return "system";
}

/** A turn's question is the verbatim instruction from turn_started. Only when
 *  that frame was not recorded do we fall back to the client-minted user row. */
function questionOf(rows: TrajRow[]): string {
  for (const row of rows) {
    if (row.userText) return row.userText;
  }
  for (const row of rows) {
    if (row.kind === "turn_started") return text(row.payload);
  }
  return "";
}

/**
 * Group a replayed trajectory by the user turn that produced it. The flat
 * timeline answers "what happened when"; a reader asking "what did my last
 * question cost" needs the frames cut at turn boundaries first.
 */
export function groupByTurn(rows: readonly TrajRow[]): TurnGroup[] {
  const byTurn = new Map<number, TrajRow[]>();
  for (const row of rows) {
    const turn = row.turn ?? 0;
    const bucket = byTurn.get(turn);
    if (bucket) bucket.push(row);
    else byTurn.set(turn, [row]);
  }

  return [...byTurn.entries()]
    .sort(([a], [b]) => a - b)
    .map(([turn, raw]) => {
      const ordered = [...raw].sort((a, b) => a.at - b.at || a.seq - b.seq);
      const durations: Record<TurnBucket, number> = { model: 0, tool: 0, recovery: 0, system: 0 };
      let startedAt = Infinity;
      let endedAt = -Infinity;
      for (const row of ordered) {
        const dur = Math.max(0, row.dur ?? 0);
        durations[bucketOf(row)] += dur;
        startedAt = Math.min(startedAt, row.at);
        endedAt = Math.max(endedAt, row.at + dur);
      }
      return {
        turn,
        question: questionOf(ordered),
        rows: ordered,
        durations,
        // An empty group cannot happen (each comes from a recorded row), but
        // avoiding Infinity in a rendered view costs one line.
        startedAt: Number.isFinite(startedAt) ? startedAt : 0,
        endedAt: Number.isFinite(endedAt) ? endedAt : 0,
      };
    });
}
