import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t } from "../i18n";
import { clock, decimals, plain, seconds, tokens } from "../i18n/format";
import type { TrajRow } from "../state/trajectory";
import { bucketOf, groupByTurn, TURN_BUCKETS, type TurnBucket, type TurnGroup } from "../state/trajectory-turns";
import type { TrajectoryAvailability } from "../port/wire";
import { categoryOf } from "./icons";
import { StudioIcon } from "./StudioIcon";
import { serialiseTrajectory, spanText, trajectoryFileName } from "./trajectory-export";

const SIGNAL_GAP = 22;
const COLLAPSE_MS = 260;

const isRecovery = (row: TrajRow) =>
  row.kind === "protocol_recovery" && /retry|discard|fail|error|recover/i.test(spanText(row.payload));
// A steer is delivered with no duration of its own, but it changed what the
// turn did, so it belongs in the turn's list beside the timed calls.
const isSteer = (row: TrajRow) => row.kind === "steer";
// Whether a row is a real step worth listing in the turn. Durations are not
// the test: a tool that finished in under a millisecond still ran, and a round
// whose timing frame was lost still produced a reply. Only the connective
// tissue (turn markers, notices, bare events) is left out.
const isActivity = (row: TrajRow) =>
  !!row.tool || row.kind === "model_round" || isSteer(row) || isRecovery(row) ||
  row.kind === "completion_report" || row.kind === "delegation_admission" ||
  row.kind === "outcome_progress" || row.kind === "readiness_audit";

const labelOf = (row: TrajRow) => {
  if (row.kind === "model_round") return t("panels.model_round");
  if (isSteer(row)) return t("panels.steer_delivered");
  if (row.tool) return row.tool;
  return spanText(row.payload) || row.kind;
};

const scrollParent = (el: HTMLElement): HTMLElement | null => {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
};

const percentile = (values: number[], p: number) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
};

/** A fact that was never on the wire is shown as missing, never as a zero that
 *  looks measured. The reader has to be able to trust every number here. */
const missing = () => <em data-missing>{t("panels.kernel_not_sent")}</em>;

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return <span><small>{label}</small><b>{value}</b></span>;
}

function Inspect({ row, index }: { row: TrajRow; index: number }) {
  const model = row.kind === "model_round";
  const tool = !!row.tool;
  const tps = model && row.out != null && row.dur ? row.out / row.dur : undefined;
  return (
    <section className="run-inspect" data-c={bucketOf(row)} data-inspect>
      <header><b>{index >= 0 ? `R${index + 1} · ` : ""}{labelOf(row)}</b><span>+{decimals(row.at, 2)}s</span></header>
      <div className="run-inspect-facts">
        <Fact label={t("common.type")} value={row.kind} />
        <Fact label={t("panels.took")} value={seconds((row.dur ?? 0) * 1000, 2)} />
        {tool && <Fact label={t("common.tool")} value={row.tool!} />}
        {model && (
          <>
            <Fact label={t("panels.first_response")} value={row.ttft != null ? seconds(row.ttft * 1000, 2) : missing()} />
            <Fact label={t("panels.peak_tokens")} value={row.peakTokens != null ? tokens(row.peakTokens) : missing()} />
            <Fact label={t("panels.avg_tokens_per_second")} value={tps != null ? plain(tps, 1) : missing()} />
            <Fact label={t("panels.total_tokens")} value={row.totalTokens != null ? tokens(row.totalTokens) : missing()} />
          </>
        )}
        {tool && (
          <>
            <Fact label={t("panels.tool_instruction")} value={row.toolArgs ?? missing()} />
            <Fact label={t("panels.tool_answer")} value={row.toolOutput ?? missing()} />
            <Fact label={t("panels.starting_at")} value={row.startedAt ? clock(row.startedAt) : missing()} />
            <Fact label={t("panels.ending_at")} value={row.endedAt ? clock(row.endedAt) : missing()} />
          </>
        )}
      </div>
      {row.assistantText && <><b className="run-assistant-label">{t("panels.assistant_reply")}</b><p data-assistant-text>{row.assistantText}</p></>}
      {row.assistantReasoning && <><b className="run-assistant-label">{t("panels.assistant_reasoning")}</b><p data-assistant-reasoning>{row.assistantReasoning}</p></>}
      <p>{spanText(row.payload)}</p>
      {row.subs.map((s, i) => <p key={i}>{spanText(s)}</p>)}
    </section>
  );
}

const bucketLabel = (key: TurnBucket) =>
  t(key === "model" ? "common.models" : key === "tool" ? "common.tool" : key === "recovery" ? "common.retry" : "common.system");

/** The time distribution is a single bar cut into one segment per user turn.
 *  A segment keeps its own bucket mix. With few turns the number rides on top;
 *  past a dozen the segments are too narrow to read, so the label is dropped
 *  from the bar and lives only in the hover title. Either way a click opens
 *  that turn below and scrolls to it. */
const DENSE_TURNS = 10;
function TurnBudgetBar({ turns, onPick }: { turns: TurnGroup[]; onPick: (turn: number) => void }) {
  const dense = turns.length > DENSE_TURNS;
  const shares = turns.map((group) => ({
    group,
    total: TURN_BUCKETS.reduce((n, key) => n + group.durations[key], 0),
  }));
  const grand = shares.reduce((n, s) => n + s.total, 0);
  const safe = Math.max(grand, .001);
  return (
    <div className="run-budget-bar run-budget-turns-bar" data-dense={dense ? "" : undefined} aria-label={t("panels.share_of_activity_time")}>
      {shares.map(({ group, total }) => {
        const label = t("panels.turn_number", { n: group.turn });
        const mix = TURN_BUCKETS.filter((key) => group.durations[key] > 0)
          .map((key) => `${bucketLabel(key)} ${seconds(group.durations[key] * 1000, 1)}`)
          .join(" · ");
        const title = `${label} · ${t("panels.time_cumulative_activity", { time: seconds(total * 1000, 1) })}${mix ? ` · ${mix}` : ""}`;
        return (
          <button type="button" key={group.turn} className="run-budget-turn" style={{ width: `${(total / safe) * 100}%` }}
            data-action="analysis.turn-bar" data-target={String(group.turn)} title={title} aria-label={title}
            onClick={() => onPick(group.turn)}>
            {TURN_BUCKETS.map((key) => group.durations[key] > 0 && (
              <i key={key} data-c={key} style={{ width: `${(group.durations[key] / Math.max(total, .001)) * 100}%` }}
                title={`${label} · ${bucketLabel(key)} ${seconds(group.durations[key] * 1000, 1)}`} />
            ))}
            {!dense && <span>{label}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** A readable first stop for a run. The flat timeline is still available as an
 *  optional detail below, but the main story is now cut at user turns: what did
 *  this question ask, what did it cost, and which call spent the time. */
export function RunAnalysis({ rows, availability, onSave, onBack }: {
  rows: TrajRow[];
  availability?: TrajectoryAvailability;
  onSave: (name: string, content: string) => Promise<string | null>;
  onBack: () => void;
}) {
  const turns = useMemo(() => groupByTurn(rows), [rows]);
  const activities = useMemo(
    () => rows.filter((r) => (r.dur ?? 0) > 0 || isRecovery(r)),
    [rows],
  );
  const span = Math.max(0, ...rows.map((r) => r.at + (r.dur ?? 0)));
  const totals = useMemo(() => {
    const out: Record<TurnBucket, number> = { model: 0, tool: 0, recovery: 0, system: 0 };
    for (const row of activities) out[bucketOf(row)] += row.dur ?? 0;
    return out;
  }, [activities]);
  const activityTotal = Object.values(totals).reduce((n, v) => n + v, 0);
  const parallel = Math.max(0, activityTotal - span);
  const rounds = activities.filter((r) => r.kind === "model_round" && r.dur);
  const tools = activities.filter((r) => r.tool);
  const recoveries = rows.filter(isRecovery);
  const signals = rows.filter((r) => !r.dur && !r.tool && r.kind !== "event");

  const [openTurn, setOpenTurn] = useState<number | null>(null);
  const [closingTurn, setClosingTurn] = useState<number | null>(null);
  const [rowPick, setRowPick] = useState<number | null>(null);
  const [copiedTurn, setCopiedTurn] = useState<number | null>(null);
  const collapseTimer = useRef<number | null>(null);
  useEffect(() => () => { if (collapseTimer.current) window.clearTimeout(collapseTimer.current); }, []);

  const toggleTurn = (turn: number) => {
    if (collapseTimer.current) window.clearTimeout(collapseTimer.current);
    setRowPick(null);
    if (openTurn === turn) {
      // Keep the body mounted for one transition so folding is animated, not a
      // jump. The timer is cleared if the reader reopens before it fires.
      setClosingTurn(turn);
      setOpenTurn(null);
      collapseTimer.current = window.setTimeout(() => setClosingTurn(null), COLLAPSE_MS);
    } else {
      setClosingTurn(null);
      setOpenTurn(turn);
    }
  };
  // From the time bar: open that turn and bring its row into view. The bar
  // sits at the top, so without the scroll the opened turn could be far below.
  const pickFromBar = (turn: number) => {
    if (openTurn !== turn) toggleTurn(turn);
    requestAnimationFrame(() => root.current?.querySelector(`[data-turn="${turn}"]`)?.scrollIntoView?.({ block: "start", behavior: "smooth" }));
  };
  const exportTurn = (group: TurnGroup) => {
    const name = trajectoryFileName(group.turn);
    void onSave(name, serialiseTrajectory(group.rows, availability)).then((to) => setSaved(to ?? name));
  };
  const copyInstruction = (group: TurnGroup) => {
    if (!navigator.clipboard?.writeText || !group.question) return;
    void navigator.clipboard.writeText(group.question).then(() => {
      setCopiedTurn(group.turn);
      window.setTimeout(() => setCopiedTurn(null), 1500);
    });
  };

  // The raw timeline keeps its old interactions; it is folded away below the
  // turn view so it no longer buries the question a reader came to inspect.
  const [pick, setPick] = useState<{ seq: number; from: "row" | "signal" } | null>(null);
  const [member, setMember] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [signalWidth, setSignalWidth] = useState(0);
  const timeline = useRef<HTMLDivElement>(null);
  const signalLine = useRef<HTMLDivElement>(null);
  const clusters: Array<{ rows: TrajRow[]; left: number }> = [];
  let anchor = -Infinity;
  for (const row of [...signals].sort((a, b) => a.at - b.at)) {
    const left = row.at / Math.max(span, 1);
    const x = left * signalWidth;
    const last = clusters[clusters.length - 1];
    if (last && x - anchor < SIGNAL_GAP) last.rows.push(row);
    else {
      clusters.push({ rows: [row], left });
      anchor = x;
    }
  }
  useLayoutEffect(() => {
    const line = signalLine.current;
    if (!line) return;
    const measure = () => setSignalWidth(line.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(line);
    return () => observer.disconnect();
  }, [signals.length > 0]);
  const [saved, setSaved] = useState<string | null>(null);
  const picked = rows.find((r) => r.seq === pick?.seq) ?? null;
  const selected = pick?.from === "row" ? pick.seq : null;
  const root = useRef<HTMLDivElement>(null);
  const clickedTop = useRef<{ el: HTMLElement; top: number } | null>(null);
  const toggleRaw = (seq: number, from: "row" | "signal", el: HTMLElement) => {
    clickedTop.current = { el, top: el.getBoundingClientRect().top };
    setMember(null);
    setPick((cur) => (cur?.seq === seq && cur.from === from ? null : { seq, from }));
  };
  useLayoutEffect(() => {
    const was = clickedTop.current;
    clickedTop.current = null;
    const box = root.current;
    if (!was || !box) return;
    const scroller = scrollParent(box);
    if (was.el.isConnected && scroller) scroller.scrollTop += was.el.getBoundingClientRect().top - was.top;
    box.querySelector("[data-inspect]")?.scrollIntoView?.({ block: "nearest" });
  }, [pick]);

  if (rows.length === 0) {
    return (
      <div className="run-empty">
        <strong>{t("panels.there_is_no_run_to")}</strong>
        <span>{t("panels.after_you_send_a_task")}</span>
      </div>
    );
  }

  const buckets: Array<[TurnBucket, string]> = [
    ["model", t("common.models")], ["tool", t("common.tool")], ["recovery", t("common.retry")], ["system", t("common.system")],
  ];
  const first = activities.length ? Math.min(...activities.map((r) => r.at)) : 0;

  return (
    <div className="run-analysis" ref={root}>
      <header className="run-analysis-head">
        <span>
          <button className="run-export run-back" type="button" data-action="pane.view" data-value="flow" aria-label={t("panels.back_to_the_conversation")} title={t("panels.back_to_the_conversation")} onClick={onBack}>
            <StudioIcon name="chevron" />
          </button>
          <b>{t("common.run_analysis")}</b>
          <small>{t("panels.this_turn_from_recorded_events")}</small>
        </span>
        <span className="run-analysis-actions">
          {saved && <small title={saved}>{t("panels.exported")}</small>}
          <span className="run-live"><i />{t("panels.n_records", { n: rows.length })}</span>
          <button
            className="run-export"
            onClick={() => {
              const name = trajectoryFileName();
              void onSave(name, serialiseTrajectory(rows, availability)).then((to) => setSaved(to ?? name));
            }}
          >
            {t("panels.export_run_record")}
          </button>
        </span>
      </header>

      <section className="run-kpis" aria-label={t("panels.run_summary")}>
        <div><small>{t("panels.total_time")}</small><strong>{seconds(span * 1000, span < 10 ? 1 : 0)}</strong><em>span</em></div>
        <div><small>{t("panels.model_p95")}</small><strong>{rounds.length ? seconds(percentile(rounds.map((r) => r.dur ?? 0), .95) * 1000, 1) : "—"}</strong><em>{t("panels.n_rounds", { n: rounds.length })}</em></div>
        <div><small>{t("panels.tool_time")}</small><strong>{seconds(totals.tool * 1000, totals.tool < 10 ? 1 : 0)}</strong><em>{t("panels.n_calls", { n: tools.length })}</em></div>
        <div><small>{t("panels.parallel_saving")}</small><strong>{seconds(parallel * 1000, parallel < 10 ? 1 : 0)}</strong><em>{t("panels.activity_time_minus_wall_time")}</em></div>
        <div><small>{t("common.retry")}</small><strong>{recoveries.length}</strong><em>{recoveries.length ? t("panels.needs_attention") : t("panels.no_anomaly")}</em></div>
        <div><small>{t("panels.first_activity")}</small><strong>{seconds(first * 1000, 1)}</strong><em>{t("panels.from_turn_start")}</em></div>
      </section>

      <section className="run-budget run-budget-turns" aria-label={t("panels.time_distribution")}>
        <div className="run-section-head"><b>{t("panels.time_distribution")}</b><span>{t("panels.by_user_turn")}</span></div>
        <TurnBudgetBar turns={turns} onPick={pickFromBar} />
        <div className="run-legend">
          {buckets.map(([key, label]) => <span key={key}><i data-c={key} />{label}</span>)}
        </div>
      </section>

      <section className="run-turns" aria-label={t("panels.activity_rounds")}>
        <div className="run-section-head"><b>{t("panels.activity_rounds")}</b><span>{t("panels.select_a_row_to_inspect")}</span></div>
        <ol>
          {turns.map((group) => {
            const expanded = openTurn === group.turn;
            const mounted = expanded || closingTurn === group.turn;
            const rowsInTurn = group.rows.filter(isActivity);
            return (
              <li key={group.turn} className="run-turn" data-turn={String(group.turn)} data-open={mounted ? "" : undefined}>
                <button className="run-turn-summary" data-action="analysis.turn" data-target={String(group.turn)}
                  aria-expanded={expanded} onClick={() => toggleTurn(group.turn)}>
                  <span className="run-turn-id">{t("panels.turn_number", { n: group.turn })}</span>
                  <span className="run-turn-metrics">{t("panels.turn_tool_model", {
                    tool: seconds(group.durations.tool * 1000, 1), model: seconds(group.durations.model * 1000, 1),
                  })}</span>
                  <span className="run-turn-question">{group.question || t("panels.no_question_recorded")}</span>
                </button>
                <button className="run-export run-turn-export" type="button" data-action="analysis.export-turn" data-target={String(group.turn)}
                  aria-label={t("panels.export_turn_record")} title={t("panels.export_turn_record")}
                  onClick={() => exportTurn(group)}>
                  {t("panels.export_turn")}
                </button>
                {mounted && (
                  <div className="run-turn-body" data-open={expanded ? "" : undefined} aria-hidden={!expanded}>
                    <div className="run-turn-sticky">
                      <div className="run-turn-prompt">
                        <small>{t("panels.user_question")}</small>
                        <pre>{group.question || t("panels.no_question_recorded")}</pre>
                        <button className="run-export" data-action="analysis.copy" onClick={() => copyInstruction(group)}>
                          {copiedTurn === group.turn ? t("panels.copied") : t("panels.copy_instruction")}
                        </button>
                      </div>
                      <div className="run-turn-activity">
                        <div className="run-section-head"><b>{t("panels.turn_activity")}</b><span>{t("panels.select_a_row_to_inspect")}</span></div>
                        <ol>
                          {rowsInTurn.map((row, index) => {
                            const open = rowPick === row.seq;
                            const bucket = bucketOf(row);
                            return (
                              <li key={row.seq} data-on={open ? "" : undefined}>
                                <button data-action="analysis.row" data-target={String(row.seq)}
                                  aria-expanded={open} onClick={() => setRowPick(open ? null : row.seq)}>
                                  <span className="run-round-id">R{index + 1}</span>
                                  <span className="run-round-kind" data-c={bucket}>{row.kind.replaceAll("_", " ")}</span>
                                  <span className="run-round-copy"><b>{labelOf(row)}</b><small>{seconds((row.dur ?? 0) * 1000, 1)}</small></span>
                                </button>
                                {open && <Inspect row={row} index={index} />}
                              </li>
                            );
                          })}
                        </ol>
                      </div>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      <details className="run-raw">
        <summary>{t("panels.raw_timeline")}</summary>
        <div className="run-timeline-controls">
          <label>{t("panels.timeline_zoom")}<input type="range" min="1" max="16" step="1" value={zoom}
            aria-label={t("panels.timeline_zoom")} aria-valuetext={`${zoom}×`} onChange={(e) => setZoom(Number(e.target.value))} /></label>
          <output>{zoom}×</output>
          <button className="run-export" onClick={() => { setZoom(1); if (timeline.current) timeline.current.scrollLeft = 0; }}>{t("panels.reset_zoom")}</button>
        </div>
        <div className="run-timeline-scroll" ref={timeline} role="region" aria-label={t("panels.timeline")} tabIndex={0}>
          <div className="run-timeline-canvas" style={{ width: `${zoom * 100}%` }}>
            {signals.length > 0 && (
              <section className="run-signals">
                <div className="run-section-head"><b>{t("panels.signal_rail")}</b><span>{t("panels.shares_the_timeline_below")}</span></div>
                <p className="run-section-note">{t("panels.records_with_no_duration_that")}</p>
                <div className="run-signal-track"><div className="run-signal-line" ref={signalLine}>
                  {clusters.map(({ rows: group, left }) => {
                    const row = group[0];
                    const open = pick?.from === "signal" && pick.seq === row.seq;
                    return (
                      <button data-action="analysis.signal" data-target={String(row.seq)} key={row.seq} style={{ left: `${left * 100}%` }} onClick={(e) => toggleRaw(row.seq, "signal", e.currentTarget)}
                        title={group.length > 1 ? t("panels.n_signals", { n: group.length }) : spanText(row.payload)}
                        aria-label={group.length > 1 ? `${t("panels.n_signals", { n: group.length })} · +${decimals(row.at, 2)}s` : `${labelOf(row)} · +${decimals(row.at, 2)}s`} aria-expanded={open}>
                        {group.length > 1 ? <b data-c={bucketOf(row)}>{group.length}</b> : <i data-c={bucketOf(row)} />}
                      </button>
                    );
                  })}
                </div></div>
                {picked && pick?.from === "signal" && (() => {
                  const group = clusters.find((c) => c.rows[0].seq === picked.seq)?.rows ?? [picked];
                  if (group.length === 1) return <Inspect row={picked} index={activities.findIndex((r) => r.seq === picked.seq)} />;
                  const chosen = group.find((r) => r.seq === member) ?? null;
                  return (
                    <div className="run-signal-group">
                      <ul>
                        {group.map((r) => (
                          <li key={r.seq}>
                            <button data-action="analysis.signal" data-target={String(r.seq)} onClick={() => setMember((cur) => (cur === r.seq ? null : r.seq))} aria-expanded={chosen?.seq === r.seq}>
                              <i data-c={bucketOf(r)} /><span>{labelOf(r)}</span><small>+{decimals(r.at, 2)}s</small>
                            </button>
                          </li>
                        ))}
                      </ul>
                      {chosen && <Inspect row={chosen} index={activities.findIndex((r) => r.seq === chosen.seq)} />}
                    </div>
                  );
                })()}
              </section>
            )}

            <section className="run-rounds">
              <div className="run-section-head"><b>{t("panels.activity_rounds")}</b><span>{t("panels.select_a_row_to_inspect")}</span></div>
              <ol>
                {activities.map((row, index) => {
                  const start = (row.at / Math.max(span, 1)) * 100;
                  const width = ((row.dur ?? 0) / Math.max(span, 1)) * 100;
                  const bucket = bucketOf(row);
                  const cat = row.tool ? categoryOf(row.tool) : bucket;
                  return (
                    <li key={row.seq} data-on={selected === row.seq ? "" : undefined}>
                      <button data-action="analysis.raw-row" data-target={String(row.seq)} onClick={(e) => toggleRaw(row.seq, "row", e.currentTarget)} aria-expanded={selected === row.seq}>
                        <span className="run-round-id">R{index + 1}</span>
                        <span className="run-round-track"><i data-c={cat} style={{ left: `${start}%`, width: `${width}%` }} /></span>
                        <span className="run-round-copy"><b>{labelOf(row)}</b><small>{seconds((row.dur ?? 0) * 1000, 1)}</small></span>
                        <span className="run-round-kind" data-c={bucket}>{row.kind.replaceAll("_", " ")}</span>
                      </button>
                      {selected === row.seq && <Inspect row={row} index={index} />}
                    </li>
                  );
                })}
              </ol>
            </section>
          </div>
        </div>
      </details>
    </div>
  );
}
