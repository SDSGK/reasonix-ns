import { useEffect, useId, useMemo, useRef, useState } from "react";
import { t } from "../i18n";
import { reason } from "../i18n/kernel";
import { fromHistory } from "../state/session";
import type { AgentPort, HistoryMessage } from "../port/port";
import type { SubagentRun } from "../port/subagent";
import { delegateStateLabel } from "./delegation";
import { Transcript } from "./Transcript";
import { AgentAvatar } from "./cards/SubagentGroup";

const POLL_MS = 1500;
const noop = async () => undefined as never;
const none = { entering: [] as string[], onEntered: () => {}, waiting: {}, onExtInvoke: () => {}, checkpoints: new Map(), onOpenProject: () => {}, onKeepHere: () => {}, takeovers: {}, needsProject: false };

/** A sub-agent run read from the kernel's own record, so what it shows does not
 *  depend on what the progress stream happened to carry. A running run is polled
 *  from where the last page ended; a finished one is read once.
 *
 *  The run can be talked to in either state. A message sent to a child that is
 *  still working corrects it at its next tool boundary; a message sent after it
 *  ended opens one more round on the same transcript. Either way the answer is
 *  read back from where the last page ended — the same place the first answer
 *  came from. */
export function AgentRunView({ port, run, shown, onShowCall }: { port: AgentPort; run: Pick<SubagentRun, "ref" | "name">; shown: boolean; onShowCall?: (callId: string) => void }) {
  const [messages, setMessages] = useState<HistoryMessage[]>([]);
  const [info, setInfo] = useState<SubagentRun>();
  const [failed, setFailed] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendFailed, setSendFailed] = useState("");
  // A message the session could not deliver yet waits in the queue: the panel
  // says so, because the answer comes later and not from this call.
  const [queued, setQueued] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskLong, setTaskLong] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  // The reader the last read installed, and how far it got: a continuation's
  // answer is read from that point, not from the beginning of the transcript.
  const read = useRef<(after: number) => Promise<void>>(async () => {});
  const reached = useRef(0);
  const taskBox = useRef<HTMLParagraphElement>(null);
  const taskId = useId();

  // The run's first user message is the task the main session handed over; it
  // heads the tab instead of reading as a line of the run. The record keeps
  // the task itself, so what is shown is the work and not the words the
  // person used to ask for it.
  const all = useMemo(() => fromHistory(messages).items, [messages]);
  const task = info?.task ?? (all[0]?.t === "user" ? all[0].text : "");
  const items = task ? all.slice(1) : all;

  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setMessages([]);
    setInfo(undefined);
    setFailed("");
    reached.current = 0;
    const fetch = async (after: number) => {
      try {
        const page = await port.subagentTranscript(run.ref, after);
        if (!current) return;
        setInfo(page.run);
        setFailed("");
        reached.current = page.next;
        if (page.messages.length) setMessages((all) => (after === 0 ? page.messages : [...all, ...page.messages]));
        if (page.next < page.total) await fetch(page.next);
        else if (page.live) timer = setTimeout(() => void fetch(page.next), POLL_MS);
      } catch (e) {
        if (current) setFailed(reason(e));
      }
    };
    read.current = fetch;
    if (shown) void fetch(0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [port, run.ref, shown]);

  // The task is folded to a few lines, so the fold is measured rather than
  // assumed: only a task that does not fit gets the fade that says there is
  // more below it.
  useEffect(() => {
    const el = taskBox.current;
    if (!el) return;
    const measure = () => setTaskLong(el.scrollHeight > el.clientHeight + 1);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [task]);

  // One more turn of the run. The sub-agent keeps its reference and its
  // transcript, so what it answers is written where the first answer is. A
  // session that is working on a turn queues the message instead of
  // refusing it, and the answer arrives when that turn ends.
  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setSendFailed("");
    try {
      const turn = await port.subagentContinue(run.ref, text);
      setDraft("");
      setQueued(!!turn.queued);
      if (turn.queued) return;
      await read.current(reached.current);
    } catch (e) {
      setSendFailed(reason(e));
    } finally {
      setSending(false);
    }
  };

  const status = info ? delegateStateLabel(info.state) : "";
  const call = info?.parentCall;
  // A run that is still working is polled live; used for the transcript and
  // the stop control, not for whether the reply box is offered.
  const live = info?.state === "running";
  // A working run says nothing about itself: the box says where a message
  // goes. A finished run still takes messages — as a correction reopened into
  // one more round — so the note says that rather than closing the door.
  const note = live ? "" : t("subagent.tab.finished");
  const canGoBack = !!(call && onShowCall);
  return (
    <div className="agentrun" data-state={info?.state}>
      <div className="agentrun-hd">
        {/* The mark and the name travel together: a name longer than the
            panel stays on one line and keeps the whole of it in its title. */}
        <span className="agentrun-id">
          <AgentAvatar name={run.name} />
          <span className="who" title={run.name}>{run.name}</span>
        </span>
        {info?.model && <span className="model">{info.model}</span>}
        {status && <span className="rt">{status}</span>}
        {info?.state === "running" && call && port.stopToolCall ? (
          <button type="button" className="agentrun-stop" data-action="agent.stop" onClick={() => void port.stopToolCall(call).catch(() => {})}>{t("subagent.tab.stop")}</button>
        ) : null}
      </div>
      {task && (
        <div className="agentrun-task" data-expanded={taskOpen} data-long={taskLong}>
          <b>
            {t("subagent.tab.task")}
            {/* The count says how much work this is: a task that reads as one
                line is a different thing from a task that is two thousand
                characters long. */}
            <small className="agentrun-task-count">{t("chat.n_chars", { n: task.length })}</small>
          </b>
          <p id={taskId} ref={taskBox}>{task}</p>
          <button
            type="button"
            className="agentrun-task-more"
            data-action="agent.task-expand"
            aria-expanded={taskOpen}
            aria-controls={taskId}
            onClick={() => setTaskOpen((open) => !open)}
          >
            <span className="agentrun-task-caret" aria-hidden="true" />
            {t(taskOpen ? "subagent.tab.task_collapse" : "subagent.tab.task_expand")}
          </button>
        </div>
      )}
      {failed && <div className="workbench-error" role="alert">{failed}</div>}
      {!failed && !info && <div className="workbench-empty">{t("common.loading")}</div>}
      {info && (
        <Transcript items={items} {...none} scroll={scroll} revision={messages.length} hidden={false} focus={null} onApprove={noop} onFullAccess={noop} onPlan={noop} onAnswer={noop} onForget={noop}
          onExtSubmit={noop} onPrepareRewind={noop} onCommitRewind={noop} onPrepareFileRevert={noop} onCommitFileRevert={noop} port={port} turnRunning={live} />
      )}
      {info && (note || canGoBack) && (
        <p className="agentrun-note">
          {note && <span className="agentrun-note-text">{note}</span>}
          {call && onShowCall && <button type="button" data-action="agent.show-call" onClick={() => onShowCall(call)}>{t("subagent.tab.back")}</button>}
        </p>
      )}
      {info && (
        <div className="agentrun-reply">
          <textarea
            data-action-change="agent.continue-draft"
            data-action-keydown="agent.continue-send"
            value={draft}
            rows={2}
            placeholder={t("subagent.tab.continue_placeholder")}
            aria-label={t("subagent.tab.continue_placeholder")}
            disabled={sending}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey) return;
              e.preventDefault();
              void send();
            }}
          />
          <button
            type="button"
            className="btn send"
            data-action="agent.continue-send"
            disabled={sending || !draft.trim()}
            aria-busy={sending}
            onClick={() => void send()}
          >
            {t(sending ? "common.sending" : "common.send")}
          </button>
        </div>
      )}
      {queued && (
        <p className="agentrun-note" data-action="agent.continue-queued" role="status">
          <span className="agentrun-note-text">{t("kernel.the_sub_agent_message_is_queued")}</span>
        </p>
      )}
      {sendFailed && <div className="workbench-error" role="alert">{sendFailed}</div>}
    </div>
  );
}
