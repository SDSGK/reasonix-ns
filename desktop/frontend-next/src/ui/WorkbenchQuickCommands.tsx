// Project-level quick commands, shown as their own workbench surface opened
// from the launcher (beside the project wiki), not as an explorer sub-view.
// A command is a name plus ordered instructions; "start" replays them in a
// terminal, step by step, and reports progress in the list. No special action
// types — "open a browser" is just an instruction the person typed.

import { useState } from "react";
import { t } from "../i18n";
import type { AgentPort } from "../port/port";
import type { TerminalInfo } from "../port/terminal";
import { quickCommands, newQuickCommandId, useQuickCommands, type QuickCommand, type QuickCommandStep } from "./projectQuickCommands";
import { useQuickCommandRunner } from "./useQuickCommandRunner";
import { StudioIcon } from "./StudioIcon";
import "../styles/quick-commands.css";

interface Props {
  root: string;
  port: AgentPort;
  terminals: TerminalInfo[];
  openTerminal: () => Promise<TerminalInfo | undefined>;
  focusTerminal: (id: string) => void;
  onError: (message: string) => void;
}

const blankStep = (): QuickCommandStep => ({
  id: newQuickCommandId(), command: "", timeoutMs: 8000, onTimeout: "stop",
});

export function WorkbenchQuickCommands({ root, port, terminals, openTerminal, focusTerminal, onError }: Props) {
  const commands = useQuickCommands(root);
  const [editing, setEditing] = useState<QuickCommand | null>(null);
  const runner = useQuickCommandRunner({ port, terminals, openTerminal, focusTerminal, onError });

  const save = (next: QuickCommand) => {
    const exists = commands.some((c) => c.id === next.id);
    quickCommands.save(root, exists ? commands.map((c) => c.id === next.id ? next : c) : [...commands, next]);
    setEditing(null);
  };

  const remove = (id: string) => quickCommands.save(root, commands.filter((c) => c.id !== id));

  return (
    <div className="quick-commands" data-surface="quick-commands-view">
      <div className="quick-commands-head">
        <span>{t("workbench.quick_commands")}</span>
        <button type="button" data-action="workbench.quick-command.add" aria-label={t("workbench.quick_command_add")}
          title={t("workbench.quick_command_add")} onClick={() => setEditing({
            id: newQuickCommandId(), name: "", steps: [blankStep()], terminalId: "",
          })}>
          <StudioIcon name="plus" />
        </button>
      </div>

      {!commands.length && <p className="quick-commands-empty">{t("workbench.quick_command_empty")}</p>}

      <ul className="quick-commands-list">
        {commands.map((cmd) => {
          const isRunning = runner.running?.commandId === cmd.id;
          const isDone = runner.done === cmd.id;
          return (
            <li key={cmd.id} className="quick-command" data-command={cmd.id}>
              <div className="quick-command-main">
                <b>{cmd.name}</b>
                <small>{cmd.steps.length} {t("workbench.quick_command_steps")}</small>
              </div>
              <div className="quick-command-actions">
                {isDone && !isRunning && <span className="quick-command-done" role="status"><StudioIcon name="check" />{t("workbench.quick_command_done")}</span>}
                {isRunning && <span className="quick-command-progress" role="status">{t("workbench.quick_command_progress", { n: runner.running!.step + 1, total: runner.running!.total })}</span>}
                {runner.activeTerminal && !isRunning && (
                  <button type="button" data-action="workbench.quick-command.open-terminal" aria-label={t("workbench.quick_command_terminal")}
                    title={t("workbench.quick_command_terminal")} onClick={() => runner.open(runner.activeTerminal!)}>
                    <StudioIcon name="terminal" />
                  </button>
                )}
                <button type="button" data-action="workbench.quick-command.edit" aria-label={t("common.edit")} title={t("common.edit")} onClick={() => setEditing({ ...cmd, steps: cmd.steps.map((s) => ({ ...s })) })}>
                  <StudioIcon name="edit" />
                </button>
                <button type="button" className="danger" data-action="workbench.quick-command.delete" aria-label={t("common.delete")} title={t("common.delete")} onClick={() => remove(cmd.id)}>
                  <StudioIcon name="trash" />
                </button>
                {isRunning ? (
                  <button type="button" className="quick-command-stop" data-action="workbench.quick-command.stop" onClick={() => runner.stop()}>
                    <StudioIcon name="stop" />{t("common.stop")}
                  </button>
                ) : (
                  <button type="button" className="quick-command-start" data-action="workbench.quick-command.start" disabled={!!runner.running} onClick={() => void runner.run(cmd)}>
                    <StudioIcon name="play" />{t("common.start")}
                  </button>
                )}
              </div>
              <details className="quick-command-preview" open>
                <summary>{t("workbench.quick_command_will_run")} · {cmd.steps.length} {t("workbench.quick_command_steps")}</summary>
                <ol className="quick-command-steps">
                  {cmd.steps.map((s, i) => (
                    <li key={s.id} data-active={isRunning && runner.running!.step === i ? "true" : undefined}>
                      <i>{i + 1}</i>
                      <code>{s.command}</code>
                      {s.waitPort ? <small>:{s.waitPort}</small> : null}
                    </li>
                  ))}
                </ol>
              </details>
            </li>
          );
        })}
      </ul>

      {editing && (
        <CommandEditor value={editing} terminals={terminals} onSave={save} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function CommandEditor({ value, terminals, onSave, onClose }: {
  value: QuickCommand;
  terminals: TerminalInfo[];
  onSave: (next: QuickCommand) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<QuickCommand>(value);
  const setStep = (id: string, patch: Partial<QuickCommandStep>) => {
    setDraft((d) => ({ ...d, steps: d.steps.map((s) => s.id === id ? { ...s, ...patch } : s) }));
  };
  return (
    <div className="quick-command-editor" role="dialog" aria-label={t("workbench.quick_command_add")}>
      <label className="quick-command-field">
        <span>{t("workbench.quick_command_name")}</span>
        <input data-action="workbench.quick-command.name" value={draft.name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} />
      </label>
      <label className="quick-command-field">
        <span>{t("workbench.quick_command_terminal")}</span>
        <select data-size="sm" data-action="workbench.quick-command.terminal" value={draft.terminalId ?? ""}
          onChange={(e) => setDraft((d) => ({ ...d, terminalId: e.target.value }))}>
          <option value="">{t("workbench.quick_command_terminal_default")}</option>
          {terminals.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}
        </select>
      </label>
      <div className="quick-command-field">
        <span>{t("workbench.quick_command_steps")}</span>
        <ol className="quick-command-editor-steps">
          {draft.steps.map((step, i) => (
            <li key={step.id}>
              <div className="step-row">
                <i>{i + 1}</i>
                <input data-action="workbench.quick-command.step" placeholder={t("workbench.quick_command_step")}
                  value={step.command} onChange={(e) => setStep(step.id, { command: e.target.value })} />
                <button type="button" data-action="workbench.quick-command.step-remove" aria-label={t("common.delete")}
                  onClick={() => setDraft((d) => ({ ...d, steps: d.steps.filter((s) => s.id !== step.id) }))}>
                  <StudioIcon name="close" />
                </button>
              </div>
              <div className="step-opts">
                <label><span>{t("workbench.quick_command_wait_port")}</span>
                  <input type="number" min="1" max="65535" data-action="workbench.quick-command.port"
                    value={step.waitPort ?? ""} onChange={(e) => setStep(step.id, { waitPort: e.target.value ? Number(e.target.value) : undefined })} />
                </label>
                <label><span>{t("workbench.quick_command_timeout")}</span>
                  <input type="number" min="100" step="100" data-action="workbench.quick-command.timeout"
                    value={step.timeoutMs} onChange={(e) => setStep(step.id, { timeoutMs: Number(e.target.value) || 8000 })} />
                </label>
                <label><span>{t("workbench.quick_command_on_timeout")}</span>
                  <select data-size="sm" data-action="workbench.quick-command.timeout-action" value={step.onTimeout}
                    onChange={(e) => setStep(step.id, { onTimeout: e.target.value as QuickCommandStep["onTimeout"] })}>
                    <option value="stop">{t("workbench.quick_command_timeout_stop")}</option>
                    <option value="next">{t("workbench.quick_command_timeout_next")}</option>
                  </select>
                </label>
              </div>
            </li>
          ))}
        </ol>
        <button type="button" data-action="workbench.quick-command.step-add" onClick={() => setDraft((d) => ({ ...d, steps: [...d.steps, blankStep()] }))}>
          <StudioIcon name="plus" />{t("workbench.quick_command_add_step")}
        </button>
      </div>
      <div className="quick-command-editor-actions">
        <button type="button" data-action="workbench.quick-command.cancel" onClick={onClose}>{t("common.cancel")}</button>
        <button type="button" className="primary" data-action="workbench.quick-command.save"
          disabled={!draft.name.trim() || !draft.steps.some((s) => s.command.trim())} onClick={() => onSave(draft)}>
          {t("common.save")}
        </button>
      </div>
    </div>
  );
}
