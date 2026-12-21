// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { boot, STORAGE } from "../i18n";
import { MockPort } from "../port/mock";
import type { HubPort, RuntimeView, WikiDiagram, WorkspaceWiki } from "../port/hub";
import type { AgentPort } from "../port/port";
import type { SideProgress } from "../port/side";
import { WorkbenchPanel } from "./WorkbenchPanel";
import { keyOf, labelOf, type Surface } from "./workbench_tabs";
import { resetWikiStore } from "./wikiGenerate";

beforeEach(() => { localStorage.setItem(STORAGE, "zh"); boot(); resetWikiStore(); });
afterEach(() => { cleanup(); localStorage.clear(); });

const ROOT = "/projects/demo";
const pane: RuntimeView = { id: "r1", base: "/rt/r1", root: ROOT, name: "demo" };

/** A hub that can read, scan and narrate a wiki; the read can be made to fail. */
function wikiHub(over: { exists?: boolean; summary?: string; failRead?: boolean; diagrams?: WikiDiagram[] } = {}) {
  const wiki: WorkspaceWiki = {
    root: ROOT, exists: over.exists ?? false, path: ".reasonix/wiki.md",
    ...(over.summary ? { summary: over.summary } : {}),
    ...(over.diagrams ? { diagrams: over.diagrams } : {}),
  };
  const port = {
    openSide: vi.fn().mockResolvedValue({ id: "side-1", idleSeconds: 300 }),
    askSide: vi.fn().mockImplementation(async (_id: string, _q: string, _quotes: string[], onProgress?: (p: SideProgress) => void) => {
      onProgress?.({ kind: "text", text: "演示项目。" });
      return "演示项目。";
    }),
    closeSide: vi.fn().mockResolvedValue(undefined),
    submit: vi.fn().mockResolvedValue(undefined),
  };
  const calls = {
    openWith: vi.fn(), openWithTargets: vi.fn().mockResolvedValue([]),
    workspaceWiki: vi.fn().mockImplementation(() =>
      over.failRead ? Promise.reject(new Error("no hub")) : Promise.resolve(wiki)),
    generateWorkspaceWiki: vi.fn().mockResolvedValue({ ...wiki, exists: true }),
    saveWorkspaceWikiSummary: vi.fn().mockResolvedValue({ ...wiki, exists: true, summary: "演示项目。" }),
    runtimes: vi.fn().mockResolvedValue([pane]),
    portFor: vi.fn().mockReturnValue(port as unknown as AgentPort),
    open: vi.fn().mockResolvedValue(pane),
  };
  return { calls, hub: calls as unknown as HubPort };
}

function draw(hub: HubPort) {
  const container = render(<WorkbenchPanel port={new MockPort()} tabs={[]} manual shown scheme="light" changes={[]}
    hub={hub} workspaceRoot={ROOT}
    onCloseManual={vi.fn()} onSurfaces={vi.fn()} onExternal={vi.fn()} />).container;
  fireEvent.click(container.querySelector<HTMLElement>('[data-action="workbench.launch-wiki"]')!);
  return container;
}

/** Open the wiki tab for a given workspace root (empty = no session). */
function drawAt(hub: HubPort, root: string) {
  const container = render(<WorkbenchPanel port={new MockPort()} tabs={[]} manual shown scheme="light" changes={[]}
    hub={hub} workspaceRoot={root}
    onCloseManual={vi.fn()} onSurfaces={vi.fn()} onExternal={vi.fn()} />).container;
  fireEvent.click(container.querySelector<HTMLElement>('[data-action="workbench.launch-wiki"]')!);
  return container;
}

const view = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-surface="wiki-view"]');
const text = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-surface="wiki-text"]');
const opens = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-action="workspace.wiki.open"]'));

describe("the workbench wiki tab", () => {
  it("gives the wiki surface a key scoped to its project root", () => {
    const surface: Surface = { kind: "wiki", root: ROOT };
    expect(keyOf(surface)).toBe(`wiki:${ROOT}`);
    expect(keyOf({ kind: "wiki", root: "/projects/other" })).toBe("wiki:/projects/other");
    expect(labelOf(surface, {})).toContain("Wiki");
  });

  it("opens from the launcher as a tab and shows the not-generated state", async () => {
    const container = draw(wikiHub().hub);
    await waitFor(() => expect(view(container)).not.toBeNull());
    expect(document.querySelector(`[role="tab"][data-key="wiki:${ROOT}"]`)).not.toBeNull();
    expect(text(container)).toBeNull();
    expect(opens(container).length).toBe(2);
  });

  it("shows a saved wiki and calls its button update", async () => {
    const container = draw(wikiHub({ exists: true, summary: "演示项目的说明。" }).hub);
    await waitFor(() => expect(text(container)?.textContent).toContain("演示项目的说明。"));
    expect(opens(container).length).toBe(1);
    expect(opens(container)[0].textContent).toContain("更新");
  });

  it("generates in a fresh conversation, not a floating window", async () => {
    const made = wikiHub({ exists: true, summary: "旧内容" });
    const container = draw(made.hub);
    await waitFor(() => expect(opens(container).length).toBeGreaterThan(0));
    fireEvent.click(opens(container)[0]);
    await waitFor(() => expect(made.calls.open).toHaveBeenCalledWith({ root: ROOT }));
    const port = made.calls.portFor.mock.results[0].value as { submit: ReturnType<typeof vi.fn> };
    await waitFor(() => expect(port.submit).toHaveBeenCalledOnce());
    const prompt = port.submit.mock.calls[0][0] as string;
    expect(prompt).toContain(".reasonix/wiki.md");
    expect(prompt).toContain(".reasonix/wiki.json");
    expect(document.querySelector('[data-action="workspace.wiki.summary"]')).toBeNull();
  });

  it("says so when the wiki could not be read", async () => {
    const container = draw(wikiHub({ failRead: true }).hub);
    await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain("读取项目 Wiki 失败"));
    // The read failed, but generating is still offered in the header.
    expect(opens(container)).toHaveLength(1);
  });

  it("reads through the hub so a transport method keeps its this", async () => {
    // A real port reaches for this.get. A detached method throws
    // "Cannot read properties of undefined (reading 'get')" before it returns
    // a promise — the exact failure a reader saw. This shape catches it.
    const hub = {
      workspaceWiki(root: string) {
        if (!this) throw new Error("lost this");
        return Promise.resolve({ root, exists: true, path: ".reasonix/wiki.md", summary: "带着 this 读到的说明。" });
      },
      openWith: vi.fn(), openWithTargets: vi.fn().mockResolvedValue([]),
    } as unknown as HubPort;
    const container = draw(hub);
    await waitFor(() => expect(text(container)?.textContent).toContain("带着 this 读到的说明。"));
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("shows the three diagrams with their titles and Mermaid source", async () => {
    const diagrams: WikiDiagram[] = [
      { kind: "architecture", title: "总体架构", mermaid: "flowchart TD\n  A-->B" },
      { kind: "flow", title: "启动流程", mermaid: "flowchart LR\n  A-->B" },
      { kind: "sequence", title: "登录时序", mermaid: "sequenceDiagram\n  A->>B: login" },
    ];
    const container = draw(wikiHub({ exists: true, summary: "说明。", diagrams }).hub);
    await waitFor(() => expect(text(container)?.textContent).toContain("说明。"));
    expect(container.querySelector('[data-surface="wiki-diagrams"]')?.textContent).toContain("项目图表");
    const drawn = Array.from(container.querySelectorAll<HTMLElement>('[data-surface="wiki-diagram"]'));
    expect(drawn).toHaveLength(3);
    expect(drawn.map((d) => d.dataset.kind)).toEqual(["architecture", "flow", "sequence"]);
    expect(drawn[0].textContent).toContain("架构图");
    expect(drawn[0].textContent).toContain("总体架构");
    expect(drawn[0].querySelector("pre")?.textContent).toContain("flowchart TD");
    expect(drawn[2].querySelector("pre")?.textContent).toContain("sequenceDiagram");
  });

  it("says there is no project instead of a read failure when no workspace is open", async () => {
    const made = wikiHub();
    const container = drawAt(made.hub, "");
    await waitFor(() => expect(container.querySelector('[role="status"], [role="alert"]')?.textContent).toContain("还没有打开项目"));
    expect(made.calls.workspaceWiki).not.toHaveBeenCalled();
  });

it("reads the wiki of the root the tab was opened for, even with a different session root", async () => {
    const made = wikiHub({ exists: true, summary: "另一个项目的说明。" });
    const container = drawAt(made.hub, "/projects/other");
    await waitFor(() => expect(text(container)?.textContent).toContain("另一个项目的说明。"));
    expect(made.calls.workspaceWiki).toHaveBeenCalledWith("/projects/other");
    expect(document.querySelector('[role="tab"][data-key="wiki:/projects/other"]')).not.toBeNull();
  });

  it("offers a retry that re-reads a failed wiki", async () => {
    const made = wikiHub({ failRead: true });
    const container = draw(made.hub);
    await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain("读取项目 Wiki 失败"));
    expect(made.calls.workspaceWiki).toHaveBeenCalledTimes(1);
    fireEvent.click(container.querySelector<HTMLElement>('[data-action="workspace.wiki.retry"]')!);
    await waitFor(() => expect(made.calls.workspaceWiki).toHaveBeenCalledTimes(2));
  });

  it("shows diagrams even when there is no written summary", async () => {
    const diagrams: WikiDiagram[] = [{ kind: "flow", title: "流程", mermaid: "flowchart LR\n A-->B" }];
    const container = draw(wikiHub({ exists: true, diagrams }).hub);
    await waitFor(() => expect(container.querySelector('[data-surface="wiki-diagrams"]')).not.toBeNull());
    expect(text(container)).toBeNull();
  });
});
