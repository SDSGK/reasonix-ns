// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { boot, STORAGE } from "../i18n";
import type { HubPort, RuntimeView, WorkspaceWiki } from "../port/hub";
import type { AgentPort } from "../port/port";
import { WorkbenchWiki } from "./WorkbenchWiki";
import { endWikiGeneration, resetWikiStore, wikiFocusRequest, watchWikiFocus } from "./wikiGenerate";

beforeEach(() => { localStorage.setItem(STORAGE, "zh"); boot(); resetWikiStore(); });
afterEach(() => { cleanup(); vi.useRealTimers(); resetWikiStore(); });

const ROOT = "/projects/demo";
const pane: RuntimeView = { id: "r-new", base: "/rt/r-new", root: ROOT, name: "demo" };
const absent: WorkspaceWiki = { root: ROOT, exists: false, path: ".reasonix/wiki.md" };
const present: WorkspaceWiki = { root: ROOT, exists: true, path: ".reasonix/wiki.md", summary: "新生成的说明。" };

function hubWith(reads: WorkspaceWiki[]) {
  let n = 0;
  const port = { submit: vi.fn().mockResolvedValue(undefined), setModel: vi.fn().mockResolvedValue(undefined) };
  const calls = {
    workspaceWiki: vi.fn(() => Promise.resolve(reads[Math.min(n++, reads.length - 1)])),
    generateWorkspaceWiki: vi.fn().mockResolvedValue(absent),
    open: vi.fn().mockResolvedValue(pane),
    portFor: vi.fn().mockReturnValue(port as unknown as AgentPort),
    openWith: vi.fn(), openWithTargets: vi.fn().mockResolvedValue([]),
  };
  return { calls, hub: calls as unknown as HubPort };
}

describe("wiki generation from the workbench page", () => {
  it("shows a busy state on every page and disables the button while writing", async () => {
    const { hub } = hubWith([absent]);
    const a = render(<WorkbenchWiki hub={hub} root={ROOT} />).container;
    const b = render(<WorkbenchWiki hub={hub} root={ROOT} />).container;
    await waitFor(() => expect(a.textContent).toContain("还没有生成"));
    fireEvent.click(a.querySelector<HTMLElement>('[data-action="workspace.wiki.open"]')!);
    // Both instances (two panes) show the shared busy state.
    await waitFor(() => expect(a.textContent).toContain("正在生成"));
    expect(b.textContent).toContain("正在生成");
    expect(a.querySelector<HTMLElement>('[data-action="workspace.wiki.open"]')?.hasAttribute("disabled")).toBe(true);
  });

  it("asks the window to focus the new generation session", async () => {
    const seen: string[] = [];
    const stop = watchWikiFocus(() => { const r = wikiFocusRequest(); if (r) seen.push(r.id); });
    const { hub } = hubWith([absent]);
    const c = render(<WorkbenchWiki hub={hub} root={ROOT} />).container;
    await waitFor(() => expect(c.querySelector('[data-action="workspace.wiki.open"]')).not.toBeNull());
    fireEvent.click(c.querySelector<HTMLElement>('[data-action="workspace.wiki.open"]')!);
    await waitFor(() => expect(seen).toContain("r-new"));
    stop();
  });

  it("re-reads every page when generation ends, without a tab switch", async () => {
    // Reads after the end signal return the freshly written wiki.
    const { hub } = hubWith([absent, present, present]);
    const a = render(<WorkbenchWiki hub={hub} root={ROOT} />).container;
    const b = render(<WorkbenchWiki hub={hub} root={ROOT} />).container;
    await waitFor(() => expect(a.textContent).toContain("还没有生成"));
    fireEvent.click(a.querySelector<HTMLElement>('[data-action="workspace.wiki.open"]')!);
    await waitFor(() => expect(a.textContent).toContain("正在生成"));
    // The file is written and the module store broadcasts the end — as the
    // watch does in production. Both pages re-read from the shared revision.
    await act(async () => { endWikiGeneration(ROOT); });
    await waitFor(() => expect(a.querySelector('[data-surface="wiki-text"]')?.textContent).toContain("新生成的说明。"));
    expect(b.querySelector('[data-surface="wiki-text"]')?.textContent).toContain("新生成的说明。");
    expect(a.textContent).not.toContain("正在生成");
  });
});
