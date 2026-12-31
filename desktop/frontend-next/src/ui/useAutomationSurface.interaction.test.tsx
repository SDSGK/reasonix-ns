// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "./testkit";
import { AutomationSurface } from "./useAutomationSurface";
import { takeDraftTemplate } from "./drafts";
import type { AgentPort } from "../port/port";
import type { AutomationBoard } from "../port/automation";

afterEach(cleanup);

const board: AutomationBoard = { tasks: [], executions: [], count: 0, workspace: "/home/me/automations" };

function setup() {
  const port = {
    automations: vi.fn(async () => board),
    workspaces: vi.fn(async () => ({ current: "/work/app", canSwitch: false, canIsolate: false, recents: [] })),
    schedules: vi.fn(async () => ({ pausedAll: false, folders: [], policy: { minIntervalMinutes: 60, maxSchedules: 8, globalTokensDay: 1, expiryDays: 30 }, schedules: [], runs: [] })),
  } as unknown as AgentPort;
  const auto = { open: true, setOpen: vi.fn(), show: vi.fn(), count: 0, setCount: vi.fn() };
  const openPane = vi.fn(async () => ({}));
  const startConversation = vi.fn(async () => {});
  render(<AutomationSurface port={port} auto={auto} startConversation={startConversation} onOpenPane={openPane} fail={vi.fn()} />);
  return { auto, openPane, startConversation };
}

describe("model-assisted automation setup", () => {
  it("opens the setup chat in the automations folder instead of the current project", async () => {
    takeDraftTemplate();
    const { auto, openPane, startConversation } = setup();
    await screen.findByText(/还没有自动化/);
    fireEvent.click(screen.getByRole("button", { name: "新建自动化" }));
    fireEvent.click(document.querySelector(".automation-dialog footer .session-rename-auto") as HTMLButtonElement);
    expect(auto.setOpen).toHaveBeenCalledWith(false);
    expect(openPane).toHaveBeenCalledWith({ root: "/home/me/automations" });
    expect(startConversation).not.toHaveBeenCalled();
    expect(takeDraftTemplate()).toContain("自动化");
  });
});
