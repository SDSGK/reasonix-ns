// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "./testkit";
import { ProjectWikiAction } from "./ProjectWikiAction";
import { closeWikiSummaryWindow } from "./ProjectWikiSummaryPanel";
import { wikiSummaryRun } from "./projectWikiSummary";
import type { HubPort, RuntimeView, TreeWorkspace, WorkspaceWiki } from "../port/hub";
import type { AgentPort } from "../port/port";
import type { SideProgress } from "../port/side";

afterEach(() => {
  closeWikiSummaryWindow();
  cleanup();
});

const ws: TreeWorkspace = { root: "/projects/demo", name: "demo", remembered: true, sessions: [] };

const scanned: WorkspaceWiki = {
  root: "/projects/demo", exists: true, path: ".reasonix/wiki.md",
  generatedAt: "2026-12-04T00:00:00Z", generator: "scan/v1",
  languages: ["TypeScript"], topDirs: ["src"], dependencies: 3,
};

const pane: RuntimeView = { id: "r1", base: "/rt/r1", root: "/projects/demo", name: "demo" };

function hub(over: Partial<Record<string, unknown>> = {}) {
  const save = vi.fn().mockResolvedValue({ ...scanned, summary: "一个演示项目。" });
  const ask = vi.fn().mockImplementation(async (_id: string, _q: string, _quotes: string[], onProgress?: (p: SideProgress) => void) => {
    onProgress?.({ kind: "text", text: "一个演示项目" });
    return "一个演示项目。";
  });
  const port = { openSide: vi.fn().mockResolvedValue({ id: "side-1", idleSeconds: 300 }), askSide: ask, closeSide: vi.fn().mockResolvedValue(undefined) };
  const calls = {
    generateWorkspaceWiki: vi.fn().mockResolvedValue(scanned),
    saveWorkspaceWikiSummary: save,
    runtimes: vi.fn().mockResolvedValue([pane]),
    portFor: vi.fn().mockReturnValue(port as unknown as AgentPort),
    workspaceWiki: vi.fn().mockResolvedValue({ root: ws.root, exists: false, path: ".reasonix/wiki.md" }),
    ...over,
  };
  return { calls, hub: calls as unknown as HubPort };
}

function draw(over: Partial<Record<string, unknown>> = {}) {
  const made = hub(over);
  const dismiss = vi.fn();
  const onError = vi.fn();
  render(<ProjectWikiAction ws={ws} hub={made.hub} dismiss={dismiss} onError={onError} />);
  return { ...made, dismiss, onError };
}

const entry = () => screen.getByRole("menuitem");
const window = () => document.querySelector('[data-action="workspace.wiki.summary"]') as HTMLElement | null;

// The scan answers at once, and the narrative a model writes lands beside it in
// a window the person can watch.
it("scans the project, then has the model write its narrative into the wiki", async () => {
  const { calls, dismiss } = draw();
  await act(async () => { fireEvent.click(entry()); });

  await waitFor(() => expect(calls.saveWorkspaceWikiSummary).toHaveBeenCalledTimes(1));
  expect(calls.generateWorkspaceWiki).toHaveBeenCalledWith("/projects/demo");
  expect(dismiss).toHaveBeenCalled();
  // The model is asked through the pane's own read-only side conversation.
  expect(calls.portFor).toHaveBeenCalledWith(pane);
  expect(calls.saveWorkspaceWikiSummary).toHaveBeenCalledWith("/projects/demo", "一个演示项目。");

  // Once the wiki is saved the window closes itself, and the run it was
  // showing is cleared: a page that displays the wiki re-reads it on its own.
  await waitFor(() => expect(wikiSummaryRun()).toBeNull());
  expect(window()).toBeNull();
});

// A narrative that fails leaves the scan where it is: the facts were written
// before the model was asked, and nothing is saved on top of them.
it("keeps the scanned facts when the narrative fails", async () => {
  const { calls } = draw({
    portFor: vi.fn().mockReturnValue({
      openSide: vi.fn().mockResolvedValue({ id: "side-1", idleSeconds: 300 }),
      askSide: vi.fn().mockRejectedValue(new Error("模型没有响应")),
      closeSide: vi.fn().mockResolvedValue(undefined),
    } as unknown as AgentPort),
  });
  await act(async () => { fireEvent.click(entry()); });

  await waitFor(() => expect(window()?.dataset.phase).toBe("failed"));
  expect(calls.generateWorkspaceWiki).toHaveBeenCalledTimes(1);
  expect(calls.saveWorkspaceWikiSummary).not.toHaveBeenCalled();
  expect(window()?.textContent).toContain("模型没有响应");
});

// A project with no pane open has no read-only conversation working in it, so
// the window says what is missing instead of asking another project's model.
it("says a pane is needed when no window is open on the project", async () => {
  const { calls } = draw({ runtimes: vi.fn().mockResolvedValue([{ ...pane, root: "/projects/other" }]) });
  await act(async () => { fireEvent.click(entry()); });

  await waitFor(() => expect(window()?.dataset.phase).toBe("failed"));
  expect(calls.saveWorkspaceWikiSummary).not.toHaveBeenCalled();
  expect(calls.portFor).not.toHaveBeenCalled();
});

// A hub that cannot write a narrative still generates the scan, the way it
// always did.
it("generates the scan alone when the hub cannot write a narrative", async () => {
  const { calls, dismiss } = draw({ saveWorkspaceWikiSummary: undefined, runtimes: undefined, portFor: undefined });
  await act(async () => { fireEvent.click(entry()); });

  await waitFor(() => expect(dismiss).toHaveBeenCalled());
  expect(calls.generateWorkspaceWiki).toHaveBeenCalledWith("/projects/demo");
  expect(window()).toBeNull();
});

// A model that answers in the new JSON contract writes its diagrams into the
// same wiki as its narrative, in the order the host promises.
it("writes the diagrams the model drew into the wiki", async () => {
  const answer = JSON.stringify({
    summary: "一个演示项目。",
    diagrams: {
      architecture: { title: "总体架构", mermaid: "flowchart TD\n  A-->B" },
      flow: { title: "启动流程", mermaid: "flowchart LR\n  A-->B" },
      sequence: { title: "登录时序", mermaid: "sequenceDiagram\n  A->>B: login" },
    },
  });
  const { calls } = draw({
    portFor: vi.fn().mockReturnValue({
      openSide: vi.fn().mockResolvedValue({ id: "side-1", idleSeconds: 300 }),
      askSide: vi.fn().mockResolvedValue(answer),
      closeSide: vi.fn().mockResolvedValue(undefined),
    } as unknown as AgentPort),
  });
  await act(async () => { fireEvent.click(entry()); });

  await waitFor(() => expect(calls.saveWorkspaceWikiSummary).toHaveBeenCalledTimes(1));
  expect(calls.saveWorkspaceWikiSummary).toHaveBeenCalledWith("/projects/demo", "一个演示项目。", [
    { kind: "architecture", title: "总体架构", mermaid: "flowchart TD\n  A-->B" },
    { kind: "flow", title: "启动流程", mermaid: "flowchart LR\n  A-->B" },
    { kind: "sequence", title: "登录时序", mermaid: "sequenceDiagram\n  A->>B: login" },
  ]);
});
