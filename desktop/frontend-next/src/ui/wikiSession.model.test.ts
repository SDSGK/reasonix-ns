// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentPort } from "../port/port";
import type { RuntimeView, TreeWorkspace } from "../port/hub";
import { generateWikiInSession } from "./wikiSession";
import { projectScope, rememberModel } from "./modelMemory";

afterEach(() => localStorage.clear());

const ROOT = "/projects/demo";
const pane: RuntimeView = { id: "r1", base: "/rt/r1", root: ROOT, name: "demo" };

function hub() {
  const port = {
    setModel: vi.fn().mockResolvedValue(undefined),
    submit: vi.fn().mockResolvedValue(undefined),
  };
  const calls = {
    generateWorkspaceWiki: vi.fn().mockResolvedValue({ root: ROOT, exists: true, path: ".reasonix/wiki.md" }),
    open: vi.fn().mockResolvedValue(pane),
    portFor: vi.fn().mockReturnValue(port as unknown as AgentPort),
  };
  return { calls, port, hub: calls as unknown as Parameters<typeof generateWikiInSession>[0] };
}

describe("generating a wiki uses the model the person last used", () => {
  it("runs the kernel scan first so the reader can parse the wiki.json", async () => {
    const made = hub();
    await generateWikiInSession(made.hub, { root: ROOT } as TreeWorkspace);
    expect(made.calls.generateWorkspaceWiki).toHaveBeenCalledWith(ROOT);
    // A well-formed wiki.json must exist before the session opens, so the
    // model edits a real schema instead of inventing one the reader rejects.
    expect(made.calls.generateWorkspaceWiki.mock.invocationCallOrder[0]).toBeLessThan(made.calls.open.mock.invocationCallOrder[0]);
  });

  it("sets the remembered project model before the first prompt", async () => {
    rememberModel(projectScope(ROOT), "deepseek/chosen");
    const made = hub();
    await generateWikiInSession(made.hub, { root: ROOT } as TreeWorkspace);
    expect(made.port.setModel).toHaveBeenCalledWith("deepseek/chosen");
    // The model must be set before the prompt is submitted, not after.
    expect(made.port.setModel.mock.invocationCallOrder[0]).toBeLessThan(made.port.submit.mock.invocationCallOrder[0]);
  });

  it("falls back to the machine-wide model for a project with no reading", async () => {
    rememberModel("", "shared/model");
    const made = hub();
    await generateWikiInSession(made.hub, { root: ROOT } as TreeWorkspace);
    expect(made.port.setModel).toHaveBeenCalledWith("shared/model");
  });

  it("leaves the default model alone when nothing is remembered", async () => {
    const made = hub();
    await generateWikiInSession(made.hub, { root: ROOT } as TreeWorkspace);
    expect(made.port.setModel).not.toHaveBeenCalled();
    expect(made.port.submit).toHaveBeenCalledOnce();
  });
});
