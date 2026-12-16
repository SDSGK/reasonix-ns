// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { ProjectWikiAction } from "./ProjectWikiAction";
import type { HubPort, RuntimeView, TreeWorkspace, WorkspaceWiki } from "../port/hub";
import type { AgentPort } from "../port/port";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const ws: TreeWorkspace = { root: "/projects/demo", name: "demo", remembered: true, sessions: [] };
const pane: RuntimeView = { id: "r1", base: "/rt/r1", root: ws.root, name: "demo" };
const absent: WorkspaceWiki = { root: ws.root, exists: false, path: ".reasonix/wiki.md" };

function hub(over: Partial<Record<string, unknown>> = {}) {
  const port = { submit: vi.fn().mockResolvedValue(undefined) };
  const calls = {
    generateWorkspaceWiki: vi.fn().mockResolvedValue({ ...absent, exists: true }),
    saveWorkspaceWikiSummary: vi.fn(),
    runtimes: vi.fn().mockResolvedValue([pane]),
    portFor: vi.fn().mockReturnValue(port as unknown as AgentPort),
    workspaceWiki: vi.fn().mockResolvedValue(absent),
    open: vi.fn().mockResolvedValue(pane),
    ...over,
  };
  return { calls, port, hub: calls as unknown as HubPort };
}

function draw(over: Partial<Record<string, unknown>> = {}) {
  const made = hub(over);
  const dismiss = vi.fn();
  const onError = vi.fn();
  render(<ProjectWikiAction ws={ws} hub={made.hub} dismiss={dismiss} onError={onError} />);
  return { ...made, dismiss, onError };
}

const entry = () => screen.getByRole("menuitem");

// Generation is a real, visible conversation: one click opens a fresh session
// on the project and starts it with a prompt that tells the model to write the
// wiki itself. There is no floating summary window any more.
describe("project wiki generation from the project menu", () => {
  it("opens a new conversation and starts it with the wiki prompt", async () => {
    const made = draw();
    await userEvent.click(entry());
    await waitFor(() => expect(made.calls.open).toHaveBeenCalledWith({ root: ws.root }));
    await waitFor(() => expect(made.port.submit).toHaveBeenCalledOnce());
    const prompt = made.port.submit.mock.calls[0][0] as string;
    expect(prompt).toContain(ws.root.split("/").at(-1));
    expect(prompt).toContain(".reasonix/wiki.md");
    expect(prompt).toContain(".reasonix/wiki.json");
    expect(made.dismiss).toHaveBeenCalled();
    expect(document.querySelector('[data-action="workspace.wiki.summary"]')).toBeNull();
  });

  it("does not submit anything when the hub cannot open a session", async () => {
    const made = draw({ open: undefined });
    fireEvent.click(entry());
    await waitFor(() => expect(made.port.submit).not.toHaveBeenCalled());
  });

  it("reports a failure to start the session instead of silently doing nothing", async () => {
    const made = draw({ open: vi.fn().mockRejectedValue(new Error("no session")) });
    await userEvent.click(entry());
    await waitFor(() => expect(made.onError).toHaveBeenCalled());
  });
});
