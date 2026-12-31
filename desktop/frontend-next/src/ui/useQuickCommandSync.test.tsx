// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import type { ConsolePort } from "../port/console";
import { quickCommands, newQuickCommandId, type QuickCommand } from "./projectQuickCommands";
import { useQuickCommandSync } from "./useQuickCommandSync";

beforeEach(() => {
  localStorage.clear();
  for (const root of Object.keys(quickCommands.all())) quickCommands.save(root, []);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const cmd = (name: string, id = newQuickCommandId()): QuickCommand => ({
  id, name, terminalId: "",
  steps: [{ id: "s1", command: "npm run dev", timeoutMs: 8000, onTimeout: "stop" }],
});

function fakeConsole(server: Record<string, unknown>) {
  return {
    quickCommands: vi.fn(async () => server),
    syncQuickCommands: vi.fn(async () => {}),
  } as unknown as ConsolePort & { quickCommands: ReturnType<typeof vi.fn>; syncQuickCommands: ReturnType<typeof vi.fn> };
}

describe("quick command store sync", () => {
  it("adopts commands the model created on the server when the page loads", async () => {
    quickCommands.save("/proj/a", [cmd("本地", "qc-local")]);
    const model = cmd("模型创建", "qc-model");
    const port = fakeConsole({ "/proj/a": [cmd("本地", "qc-local"), model] });
    renderHook(() => useQuickCommandSync(port));
    await waitFor(() => expect(quickCommands.of("/proj/a").map((c) => c.id)).toEqual(["qc-local", "qc-model"]));
  });

  it("pushes browser-local commands when the server has no synced table yet", async () => {
    quickCommands.save("/proj/a", [cmd("本地", "qc-local")]);
    const port = fakeConsole({});
    renderHook(() => useQuickCommandSync(port));
    await waitFor(() => expect(port.syncQuickCommands).toHaveBeenCalled());
    expect(quickCommands.of("/proj/a").map((c) => c.id)).toEqual(["qc-local"]);
    const sent = port.syncQuickCommands.mock.calls.at(-1)?.[0] as Record<string, QuickCommand[]>;
    expect(sent["/proj/a"].map((c) => c.id)).toEqual(["qc-local"]);
  });

  it("pulls model edits while open and pushes local saves", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    quickCommands.save("/proj/a", [cmd("本地", "qc-local")]);
    const server: Record<string, unknown> = { "/proj/a": [cmd("本地", "qc-local")] };
    const port = fakeConsole(server);
    renderHook(() => useQuickCommandSync(port));
    // The model adds a command on its side; the next poll brings it into the panel.
    server["/proj/a"] = [...(server["/proj/a"] as QuickCommand[]), cmd("模型加的", "qc-model-added")];
    await vi.advanceTimersByTimeAsync(3200);
    await waitFor(() => expect(quickCommands.of("/proj/a").map((c) => c.id)).toContain("qc-model-added"));
    // A local save still goes to the server.
    quickCommands.save("/proj/a", [...quickCommands.of("/proj/a"), cmd("手动加的", "qc-manual")]);
    expect(port.syncQuickCommands).toHaveBeenCalled();
  });
});
