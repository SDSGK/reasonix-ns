// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentPort } from "../port/port";
import type { TerminalInfo } from "../port/terminal";
import { useQuickCommandRunner } from "./useQuickCommandRunner";
import type { QuickCommand, QuickCommandStep } from "./projectQuickCommands";

afterEach(() => cleanup());

const terminal: TerminalInfo = {
  id: "t1", name: "zsh", shell: "/bin/zsh", dir: "/p", cols: 80, rows: 24,
  running: true, busy: false, created: "now",
};

const step = (command: string, patch: Partial<QuickCommandStep> = {}): QuickCommandStep => ({
  id: command, command, timeoutMs: 80, onTimeout: "stop", ...patch,
});

function harness(opts: {
  probe?: (port: number) => Promise<boolean>;
  openTerminal?: () => Promise<TerminalInfo | undefined>;
  streamTerminal?: (id: string, onFrame: (f: { kind: string; data?: string }) => void) => { close(): void };
} = {}) {
  const written: string[] = [];
  const open = vi.fn(async () => opts.openTerminal ? opts.openTerminal() : terminal);
  const focus = vi.fn();
  const defaultStream = (_id: string, onFrame: (f: { kind: string; data?: string }) => void) => {
    onFrame({ kind: "replay", data: "$ " });
    return { close: vi.fn() };
  };
  const port = {
    terminalInput: vi.fn(async (_id: string, data: string) => { written.push(data); }),
    streamTerminal: vi.fn(opts.streamTerminal ?? defaultStream),
  } as unknown as AgentPort;
  const probe = vi.fn(async (p: number) => opts.probe ? opts.probe(p) : true);
  let current: ReturnType<typeof useQuickCommandRunner>;
  function Probe() {
    current = useQuickCommandRunner({ port, terminals: [terminal], openTerminal: open, focusTerminal: focus, onError: vi.fn(), probe });
    return null;
  }
  const view = render(<Probe />);
  return { written, open, focus, probe, view, get: () => current! };
}

const fire = async (h: ReturnType<typeof harness>, command: QuickCommand) => {
  await act(async () => { void h.get().run(command); });
};

describe("the quick-command runner", () => {
  it("writes steps in order and reports done", async () => {
    const h = harness();
    const command: QuickCommand = { id: "c1", name: "serve", terminalId: "", steps: [step("npm run dev"), step("open http://localhost:5173")] };
    await fire(h, command);
    expect(h.get().running).toEqual({ commandId: "c1", step: 0, total: 2 });
    await waitFor(() => expect(h.get().done).toBe("c1"));
    expect(h.written).toEqual(["npm run dev;\r", "open http://localhost:5173;\r"]);
    expect(h.get().running).toBeNull();
  });

  it("waits for a port before advancing", async () => {
    let up = false;
    const h = harness({ probe: async () => up });
    const command: QuickCommand = { id: "c2", name: "publish", terminalId: "", steps: [
      step("npm run serve", { waitPort: 5173, timeoutMs: 3000, onTimeout: "stop" }),
      step("echo done"),
    ] };
    await fire(h, command);
    await new Promise((r) => setTimeout(r, 120));
    expect(h.written).toEqual(["npm run serve;\r"]); // still waiting
    up = true;
    await waitFor(() => expect(h.written).toContain("echo done;\r"), { timeout: 2000 });
  });

  it("stops on timeout when configured to stop", async () => {
    const h = harness({ probe: async () => false });
    const command: QuickCommand = { id: "c3", name: "x", terminalId: "", steps: [
      step("first", { waitPort: 9999, timeoutMs: 100, onTimeout: "stop" }),
      step("never"),
    ] };
    await fire(h, command);
    await new Promise((r) => setTimeout(r, 250));
    expect(h.written).toEqual(["first;\r"]);
    expect(h.get().done).toBeNull();
  });

  it("continues on timeout when configured to advance", async () => {
    const h = harness({ probe: async () => false });
    const command: QuickCommand = { id: "c4", name: "x", terminalId: "", steps: [
      step("first", { waitPort: 9999, timeoutMs: 100, onTimeout: "next" }),
      step("second"),
    ] };
    await fire(h, command);
    await waitFor(() => expect(h.written).toContain("second;\r"), { timeout: 2000 });
    expect(h.written).toEqual(["first;\r", "second;\r"]);
  });

  it("uses the chosen terminal when it still exists, otherwise opens one", async () => {
    const h = harness();
    const command: QuickCommand = { id: "c5", name: "x", terminalId: "t1", steps: [step("echo hi")] };
    await fire(h, command);
    expect(h.open).not.toHaveBeenCalled();
    expect(h.get().activeTerminal).toBe("t1");
    await waitFor(() => expect(h.get().done).toBe("c5"));
  });

  it("opens a terminal when no id is chosen", async () => {
    const h = harness();
    const command: QuickCommand = { id: "c5b", name: "x", terminalId: "", steps: [step("echo hi")] };
    await fire(h, command);
    expect(h.open).toHaveBeenCalledOnce();
    expect(h.get().activeTerminal).toBe("t1");
  });

  it("stop() ends a running sequence", async () => {
    const h = harness({ probe: async () => false });
    const command: QuickCommand = { id: "c6", name: "x", terminalId: "", steps: [
      step("a", { waitPort: 5173, timeoutMs: 5000, onTimeout: "stop" }), step("b"),
    ] };
    await fire(h, command);
    await act(async () => { h.get().stop(); });
    await new Promise((r) => setTimeout(r, 120));
    expect(h.written).toEqual(["a;\r"]);
    expect(h.get().running).toBeNull();
  });

  it("keeps typing every step when the panel unmounts mid-run", async () => {
    // Opening the terminal switches the workbench tab and unmounts this
    // component. The sequence must still type all steps into the terminal.
    const h = harness();
    const command: QuickCommand = { id: "c7", name: "launch", terminalId: "", steps: [
      step('export PATH="..."'), step('cd "/proj"'), step("pnpm build:host"),
    ] };
    await fire(h, command);
    expect(h.written).toContain('export PATH="...";\r');
    h.view.unmount();
    await waitFor(() => expect(h.written).toEqual([
      'export PATH="...";\r', 'cd "/proj";\r', "pnpm build:host;\r",
    ]));
  });

  it("waits for a fresh shell's first frame before typing step 1", async () => {
    let emit: (() => void) | undefined;
    const h = harness({
      streamTerminal: (_id, onFrame) => {
        emit = () => onFrame({ kind: "replay", data: "$ " });
        return { close: vi.fn() };
      },
    });
    const command: QuickCommand = { id: "c8", name: "fresh", terminalId: "", steps: [step("npm run dev")] };
    await fire(h, command);
    await waitFor(() => expect(emit).toBeTypeOf("function"));
    // The shell has not printed its prompt yet — nothing typed, no double echo.
    expect(h.written).toEqual([]);
    await act(async () => { emit!(); });
    await waitFor(() => expect(h.written).toEqual(["npm run dev;\r"]));
  });
});
