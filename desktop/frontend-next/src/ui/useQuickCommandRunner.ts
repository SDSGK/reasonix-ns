// Runs a project quick command: opens (or reuses) a terminal, then writes the
// steps in order. A step with a wait port advances when that port answers, with
// a timeout fallback so a long-running command still moves on. Everything is
// cancellable — closing the panel or pressing "end" stops the sequence.

import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentPort } from "../port/port";
import type { TerminalInfo } from "../port/terminal";
import { t } from "../i18n";
import type { QuickCommand } from "./projectQuickCommands";

const PORT_POLL_MS = 400;
const PLAIN_STEP_MS = 350;

export interface RunState {
  commandId: string;
  step: number;       // 0-based index of the step currently running
  total: number;
}

export type PortProbe = (port: number, signal: AbortSignal) => Promise<boolean>;

/** The default probe treats any network-level answer as "the port is up".
 * no-cors keeps a CORS refusal from looking like a closed port. */
export const probePort: PortProbe = async (port, signal) => {
  try {
    await fetch(`http://127.0.0.1:${port}/`, { mode: "no-cors", signal, cache: "no-store" });
    return true;
  } catch {
    return false;
  }
};

interface Props {
  port: AgentPort;
  terminals: TerminalInfo[];
  openTerminal: () => Promise<TerminalInfo | undefined>;
  focusTerminal: (id: string) => void;
  onError: (message: string) => void;
  probe?: PortProbe;
}

export function useQuickCommandRunner({ port, terminals, openTerminal, focusTerminal, onError, probe = probePort }: Props) {
  const [running, setRunning] = useState<RunState | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [activeTerminal, setActiveTerminal] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const heldTerminals = useRef(terminals);
  heldTerminals.current = terminals;

  const stop = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    setRunning(null);
  }, []);

  useEffect(() => () => { abort.current?.abort(); }, []);

  const run = useCallback(async (command: QuickCommand) => {
    if (abort.current || !command.steps.length) return;
    const controller = new AbortController();
    abort.current = controller;
    setDone(null);
    const signal = controller.signal;
    // A plain timer: stopping is checked between steps (and on each port poll),
    // so an abort takes effect within one poll interval without wiring an
    // abort listener that the action census cannot certify as a platform sink.
    const wait = (ms: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, ms); });

    try {
      // Reuse the chosen terminal when it is still there; otherwise open the
      // default one. A stale id silently falls back so a saved command keeps
      // working after its terminal was closed.
      let id = command.terminalId && heldTerminals.current.some((x) => x.id === command.terminalId)
        ? command.terminalId : "";
      if (!id) {
        const opened = await openTerminal();
        if (!opened || signal.aborted) return;
        id = opened.id;
      }
      setActiveTerminal(id);

      for (let i = 0; i < command.steps.length; i++) {
        if (signal.aborted) return;
        setRunning({ commandId: command.id, step: i, total: command.steps.length });
        const item = command.steps[i];
        await port.terminalInput(id, item.command + "\n");
        if (signal.aborted) return;

        if (item.waitPort) {
          const until = Date.now() + item.timeoutMs;
          let up = false;
          while (Date.now() < until && !signal.aborted) {
            up = await probe(item.waitPort, signal);
            if (up) break;
            await wait(PORT_POLL_MS);
          }
          if (signal.aborted) return;
          if (!up && item.onTimeout === "stop") break;
        } else {
          await wait(PLAIN_STEP_MS);
        }
      }
      if (!signal.aborted) setDone(command.id);
    } catch (e) {
      if (!signal.aborted) onError(t("workbench.quick_command_failed", { why: String(e) }));
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setRunning(null);
      }
    }
  }, [port, openTerminal, focusTerminal, onError, probe]);

  const open = useCallback((id: string) => {
    if (id) focusTerminal(id);
  }, [focusTerminal]);

  return { run, stop, running, done, activeTerminal, open };
}
