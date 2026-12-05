// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentPort } from "../port/port";
import type { HubPort, RuntimeView } from "../port/hub";
import { useOpenPane } from "./useOpenPane";
import { openedNewCount } from "./newsession";

afterEach(() => cleanup());

function harness(id: string, runtimes: RuntimeView[] = [], panePorts = new Map<string, AgentPort>()) {
  const hub = {
    open: vi.fn().mockResolvedValue({ id, root: "/w", name: "w" } as RuntimeView),
    close: vi.fn(),
  };
  const hook = renderHook(() => useOpenPane({
    hub: hub as unknown as HubPort,
    runtimes,
    panePorts,
    active: "other",
    reportsRef: { current: {} },
    runsRef: { current: {} },
    setRuntimes: vi.fn(),
    setActive: vi.fn(),
    setTakeover: vi.fn(),
    reloadPanes: vi.fn(async () => {}),
    sw: { path: "", pending: false, opening: () => false, begin: () => 1, current: () => true, landed: vi.fn(), end: vi.fn(), cancel: vi.fn() },
  }));
  return {
    hub,
    open: async (req: { root?: string; sessionPath?: string }) => {
      await act(async () => { await hook.result.current(req); });
    },
  };
}

it("says a pane opened without a session is a new conversation", async () => {
  const pane = harness("r-new");
  await pane.open({ root: "/w" });
  expect(openedNewCount("r-new")).toBe(1);
});

it("says nothing about a pane opened on a conversation that already exists", async () => {
  const pane = harness("r-old");
  await pane.open({ root: "/w", sessionPath: "/w/history.jsonl" });
  expect(openedNewCount("r-old")).toBe(0);
});

it("says so again when a new conversation lands on the pane that is already there", async () => {
  const port = {
    agentPresets: vi.fn().mockRejectedValue(new Error("presets unavailable")),
    selectAgentComposition: vi.fn().mockResolvedValue(null),
    resume: vi.fn().mockResolvedValue(null),
  };
  const pane = harness("r-blank", [{ id: "blank", root: "/w" } as RuntimeView], new Map([["blank", port as unknown as AgentPort]]));
  await pane.open({ root: "/w" });
  expect(pane.hub.open).not.toHaveBeenCalled();
  expect(openedNewCount("blank")).toBe(1);
});
