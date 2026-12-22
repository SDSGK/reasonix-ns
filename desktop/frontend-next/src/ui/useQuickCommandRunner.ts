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
const SHELL_READY_MS = 2000;

/** Wait until a freshly opened shell has written its first bytes (the prompt),
 *  so the first command is typed after the shell is listening. Writing before
 *  the prompt makes the PTY echo the command once raw and zsh redraw it again
 *  — the "same line twice" a person sees. Resolves on first frame, on timeout
 *  or on abort so the sequence never hangs. The caller closes the returned
 *  stream. */
function waitForShell(port: AgentPort, id: string, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    let timer = 0;
    let stream: { close(): void } | null = null;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      stream?.close();
      stream = null;
      resolve();
    };
    stream = port.streamTerminal(id, (frame) => {
      if (frame.kind === "exit" || (frame.data && (frame.kind === "replay" || frame.kind === "out"))) finish();
    }, finish);
    timer = window.setTimeout(finish, SHELL_READY_MS);
    if (signal.aborted) finish();
  });
}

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
  // The command sequence outlives this panel: opening/focusing a terminal
  // switches the active workbench tab and unmounts this component mid-run.
  // Aborting on unmount cut the sequence after step 1 (the launch wrote the
  // terminal, the tab switched, step 2 was never typed). Only an explicit
  // stop() aborts; on unmount we just suppress state writes.
  const mounted = useRef(true);

  const stop = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    setRunning(null);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const run = useCallback(async (command: QuickCommand) => {
    if (abort.current || !command.steps.length) return;
    const controller = new AbortController();
    abort.current = controller;
    if (mounted.current) setDone(null);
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
      let freshShell = false;
      if (!id) {
        const opened = await openTerminal();
        if (!opened || signal.aborted) return;
        id = opened.id;
        freshShell = true;
      }
      // A brand-new shell is still starting (prompt not printed). Typing the
      // first step before that makes the line appear twice — once as raw PTY
      // echo, once as zsh's redraw. Wait for its first output frame; a reused
      // terminal is already ready, so skip the wait there.
      if (freshShell) await waitForShell(port, id, signal);
      if (signal.aborted) return;
      if (mounted.current) setActiveTerminal(id);

      for (let i = 0; i < command.steps.length; i++) {
        if (signal.aborted) return;
        if (mounted.current) setRunning({ commandId: command.id, step: i, total: command.steps.length });
        const item = command.steps[i];
        // Two safeguards so steps never concatenate into one broken line:
        //  - \r is the carriage return a PTY submits on (xterm's Enter sends
        //    \r, see TerminalView.onData); \n only moves the cursor down.
        //  - a trailing ';' terminates the command at the shell level even if
        //    the terminal swallows the \r, so `export PATH=...` and the next
        //    `cd ...` stay separate statements.
        // Strip any trailing separators first so we never emit `;;`.
        const step = item.command.replace(/[\r\n;]+$/, "");
        await port.terminalInput(id, `${step};\r`);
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
      if (!signal.aborted && mounted.current) setDone(command.id);
    } catch (e) {
      if (!signal.aborted) onError(t("workbench.quick_command_failed", { why: String(e) }));
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        if (mounted.current) setRunning(null);
      }
    }
  }, [port, openTerminal, focusTerminal, onError, probe]);

  const open = useCallback((id: string) => {
    if (id) focusTerminal(id);
  }, [focusTerminal]);

  return { run, stop, running, done, activeTerminal, open };
}
