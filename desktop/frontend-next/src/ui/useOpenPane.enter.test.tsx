// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { AgentPort } from "../port/port";
import type { HubPort, RuntimeView } from "../port/hub";
import { useOpenPane } from "./useOpenPane";

it("enters the session view before resume finishes loading its history", async () => {
  let finish!: () => void;
  const resume = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  const setActive = vi.fn();
  const hook = renderHook(() => useOpenPane({
    hub: { open: vi.fn(), close: vi.fn() } as unknown as HubPort,
    runtimes: [{ id: "blank", root: "/w" } as RuntimeView],
    panePorts: new Map<string, AgentPort>([["blank", { resume } as unknown as AgentPort]]),
    active: "other",
    reportsRef: { current: {} },
    runsRef: { current: {} },
    setRuntimes: vi.fn(),
    setActive,
    setTakeover: vi.fn(),
    reloadPanes: vi.fn(async () => {}),
    sw: { path: "", pending: false, opening: () => false, begin: () => 1, current: () => true, landed: vi.fn(), end: vi.fn(), cancel: vi.fn() },
  }));

  let settled = false;
  const flight = hook.result.current({ root: "/w", sessionPath: "/w/history.jsonl" }).then(() => { settled = true; });
  await act(async () => { await Promise.resolve(); });
  expect(setActive).toHaveBeenCalledWith("blank");
  expect(settled).toBe(false);
  await act(async () => { finish(); await flight; });
});
