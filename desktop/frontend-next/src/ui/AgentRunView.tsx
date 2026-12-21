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
 *  from where the last page ended; a finished one is read once. The panel is a
 *  reader: a child is steered from the conversation, not from a box here. */
export function AgentRunView({ port, run, shown, onShowCall }: { port: AgentPort; run: Pick<SubagentRun, "ref" | "name">; shown: boolean; onShowCall?: (callId: string) => void }) {
  const [messages, setMessages] = useState<HistoryMessage[]>([]);
  const [info, setInfo] = useState<SubagentRun>();
  const [failed, setFailed] = useState("");
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskLong, setTaskLong] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const taskBox = useRef<HTMLParagraphElement>(null);
  const taskId = useId();

  // The run's first user message is the task the main session handed over; it
  // heads the tab instead of reading as a line of the run. The record keeps
  // the task itself, so what is shown is the work and not the words the
  // person used to ask for it.
  const all = useMemo(() => fromHistory(messages).items, [messages]);
  // The task heads the tab instead of reading as a line of the run. Only drop
  // the first item when it really is that user message: a task the host wrote
  // is stripped by fromHistory, so all[0] is the first assistant turn — and
  // slicing it removes that turn's thinking, which is the work worth seeing.
  const task = info?.task ?? (all[0]?.t === "user" ? all[0].text : "");
  const items = all[0]?.t === "user" ? all.slice(1) : all;

  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setMessages([]);
    setInfo(undefined);
    setFailed("");
    const fetch = async (after: number) => {
      try {
        const page = await port.subagentTranscript(run.ref, after);
        if (!current) return;
        setInfo(page.run);
        setFailed("");
        if (page.messages.length) setMessages((all) => (after === 0 ? page.messages : [...all, ...page.messages]));
        if (page.next < page.total) await fetch(page.next);
        else if (page.live) timer = setTimeout(() => void fetch(page.next), POLL_MS);
      } catch (e) {
        if (current) setFailed(reason(e));
      }
    };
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

  const status = info ? delegateStateLabel(info.state) : "";
  const call = info?.parentCall;
  // A run that is still working is polled live: it drives the transcript and
  // the stop control. Reading is still available for a continuation steered
  // from the conversation, which writes to the same transcript.
  const live = info?.state === "running";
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
      {info && canGoBack && (
        <p className="agentrun-note">
          {call && onShowCall && <button type="button" data-action="agent.show-call" onClick={() => onShowCall(call)}>{t("subagent.tab.back")}</button>}
        </p>
      )}
    </div>
  );
}
