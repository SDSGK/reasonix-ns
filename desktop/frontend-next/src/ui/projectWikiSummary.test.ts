// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SideProgress } from "../port/side";
import type { RuntimeView, TreeWorkspace, WorkspaceWiki } from "../port/hub";
import { clearWikiSummary, subscribeWikiSummary, wikiSummaryRun, writeWikiSummary } from "./projectWikiSummary";

const ROOT = "/tmp/project";
const WS: TreeWorkspace = { root: ROOT, name: "project" } as TreeWorkspace;
const FACTS: WorkspaceWiki = { root: ROOT, exists: true, path: ".reasonix/wiki.md", summary: "a project" };

const runtime = (): RuntimeView => ({ id: "rt1", base: "http://x", root: ROOT, name: "project" } as RuntimeView);

/** A hub whose side conversation answers however the test says it does. */
function hubWith(ask: (onProgress?: (p: SideProgress) => void, signal?: AbortSignal) => Promise<string>) {
  const port = {
    openSide: async () => ({ id: "side-1", idleSeconds: 300 }),
    askSide: async (_id: string, _q: string, _quotes: string[], onProgress?: (p: SideProgress) => void, signal?: AbortSignal) =>
      ask(onProgress, signal),
    closeSide: async () => {},
  };
  return {
    generateWorkspaceWiki: async () => FACTS,
    saveWorkspaceWikiSummary: async () => ({ ...FACTS, summary: "written" }),
    runtimes: async () => [runtime()],
    portFor: () => port as never,
  };
}

afterEach(() => {
  clearWikiSummary();
  vi.useRealTimers();
});

describe("the project wiki narrative", () => {
  it("shows what the model is doing before it writes a word", async () => {
    const stages: string[] = [];
    await writeWikiSummary(hubWith(async (onProgress) => {
      onProgress?.({ kind: "thinking", reasoning: "reading the README" });
      stages.push(wikiSummaryRun()?.stage ?? "");
      onProgress?.({ kind: "tool", tool: "read_file" });
      stages.push(wikiSummaryRun()?.stage ?? "");
      onProgress?.({ kind: "text", text: "A project." });
      return "A project.";
    }), WS);
    expect(stages).toEqual(["thinking", "read_file"]);
    expect(wikiSummaryRun()?.phase).toBe("done");
    // What the panel draws is what was saved, which is the narrative the model
    // wrote - not the last fragment that arrived over the wire.
    expect(wikiSummaryRun()?.text).toBe("written");
  });

  it("clears the stage once the narrative starts arriving", async () => {
    let stage = "";
    await writeWikiSummary(hubWith(async (onProgress) => {
      onProgress?.({ kind: "tool", tool: "read_file" });
      onProgress?.({ kind: "text", text: "A" });
      stage = wikiSummaryRun()?.stage ?? "x";
      return "A";
    }), WS);
    expect(stage).toBe("");
  });

  it("keeps the facts when the narrative never comes", async () => {
    await writeWikiSummary(hubWith(async () => ""), WS);
    expect(wikiSummaryRun()?.phase).toBe("failed");
    expect(wikiSummaryRun()?.facts).toEqual(FACTS);
  });

  it("fails rather than waits forever when the provider never answers", async () => {
    vi.useFakeTimers();
    const pending = writeWikiSummary(hubWith(async (_onProgress, signal) => new Promise<string>((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })), WS);
    await vi.advanceTimersByTimeAsync(3 * 60_000 + 100);
    await pending;
    expect(wikiSummaryRun()?.phase).toBe("failed");
    expect(wikiSummaryRun()?.error).not.toContain("AbortError");
    expect(wikiSummaryRun()?.error).not.toContain("aborted");
    expect(wikiSummaryRun()?.facts).toEqual(FACTS);
  });

  it("notifies a listener as the run moves", async () => {
    const seen: (string | undefined)[] = [];
    const off = subscribeWikiSummary(() => seen.push(wikiSummaryRun()?.phase));
    await writeWikiSummary(hubWith(async () => "A project."), WS);
    off();
    expect(seen).toContain("scanning");
    expect(seen).toContain("writing");
    expect(seen).toContain("done");
  });
});
