import type { HistoryMessage } from "./session";

/** running is a run this window's kernel is executing now; interrupted is one
 *  whose owner is gone without a result. queued is one that is opened but
 *  waits for a slot: it is not working yet. */
export type SubagentState = "running" | "queued" | "completed" | "failed" | "cancelled" | "interrupted";

/** One sub-agent run a conversation spawned: GET /subagents. */
export interface SubagentRun {
  ref: string;
  name: string;
  /** What this run was asked to do, in the model's own words. It is what
   *  tells two runs of the same skill apart, where the name says the same
   *  thing about both. */
  label?: string;
  /** The task the main session handed over, word for word. It is the work
   *  the run was given; the label is only its first line. Absent for a record
   *  written before the task was kept beside the run. */
  task?: string;
  kind: string;
  model: string;
  effort?: string;
  /** Where the run stands. Only a running one may be talked to: a run that
   *  has ended is closed, and the kernel refuses a message to it
   *  (subagent.not_running). */
  state: SubagentState;
  /** What a queued run waits for: a slot, a writer slot, or another run's
   *  write claim. Empty when the run is not waiting. */
  waitCause?: string;
  /** The transcript tool call that spawned the run. */
  parentCall?: string;
  startedAt: number;
  updatedAt: number;
  /** What the run's own conversation weighed, estimated by the kernel from
   *  the transcript it kept. It is an estimate and not a bill, but it is the
   *  same measure for every run, so two sub-agents can be compared. Absent
   *  means the kernel did not count it. */
  tokens?: number;
}

/** One page of a run's conversation: GET /subagents/{ref}/transcript. Rows keep
 *  the run's own indices; next is where the following page starts. */
export interface SubagentTranscript {
  run: SubagentRun;
  messages: HistoryMessage[];
  after: number;
  next: number;
  total: number;
  live: boolean;
}

/** One continued turn of a run: POST /subagents/{ref}/submit. The run keeps its
 *  reference and its transcript, so the answer is read from the same place the
 *  first one was read from. */
export interface SubagentTurn {
  ref: string;
  answer: string;
  read?: string[];
  wrote?: string[];
  /** The message is waiting in the session queue: the turn that holds the
   *  session ends before it reaches the run. */
  queued?: boolean;
  /** The queue entry that holds it, so the waiting message can be taken back. */
  itemId?: string;
}
