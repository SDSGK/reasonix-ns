import { expect, it } from "vitest";
import type { Item } from "../../state/session";
import { deliveriesByReply, turnBundles } from "./deliveries";
import { fromHistory, initialState, reduce } from "../../state/session";

it("keeps the latest declaration per file within a turn and preserves previous turns", () => {
  const tool = (id: string, description: string): Item => ({ t: "tool", id, running: false, children: [], tool: {
    name: "present_files", readOnly: true, deliveries: [{ path: "report.md", description }],
  } });
  const items: Item[] = [
    { t: "user", id: "u1", text: "one" },
    tool("t1", "old"), tool("t2", "new"),
    { t: "say", id: "s1", text: "done", done: true },
    { t: "user", id: "u2", text: "two" },
    tool("t3", "second"),
    { t: "say", id: "s2", text: "done", done: true },
  ];
  const map = deliveriesByReply(items);
  expect(map.get("s1")?.map((f) => f.description)).toEqual(["new"]);
  expect(map.get("s2")?.map((f) => f.description)).toEqual(["second"]);
});

it("sums repeated edits of one file into the finished turn's snapshot", () => {
  const edit = (id: string, diff: string, added: number, removed: number): Item => ({ t: "tool", id, running: false, children: [], tool: {
    name: "edit_file", readOnly: false, args: JSON.stringify({ path: "src/api.js" }),
    diff, added, removed,
  } });
  const items: Item[] = [
    { t: "user", id: "u1", text: "go" },
    edit("t1", "--- a/src/api.js\n+++ b/src/api.js\n@@ -1 +1 @@\n+a", 1, 0),
    edit("t2", "--- a/src/api.js\n+++ b/src/api.js\n@@ -4 +4 @@\n+b", 2, 1),
    { t: "say", id: "s1", text: "done", done: true },
  ];
  const served = deliveriesByReply(items).get("s1")!;
  expect(served.map((f) => [f.path, f.added, f.removed])).toEqual([["src/api.js", 3, 1]]);
  expect(served[0].diff).toContain("+a");
  expect(served[0].diff).toContain("+b");
});

it("includes ordinary edit/write changes as a finished turn's snapshot", () => {
  const edit = (id: string): Item => ({ t: "tool", id, running: false, children: [], tool: {
    name: "edit_file", readOnly: false, args: JSON.stringify({ path: "src/api.js" }),
    diff: "@@\n+a\n+b", added: 2, removed: 0,
  } });
  const items: Item[] = [
    { t: "user", id: "u1", text: "go" },
    edit("t1"),
    { t: "say", id: "s1", text: "done", done: true },
  ];
  const map = deliveriesByReply(items);
  expect(map.get("s1")?.map((f) => [f.path, f.added])).toEqual([["src/api.js", 2]]);
});

it("holds back the running turn's snapshot so the floating card owns it", () => {
  const edit = (id: string, running: boolean): Item => ({ t: "tool", id, running, children: [], tool: {
    name: "edit_file", readOnly: false, args: JSON.stringify({ path: "src/api.js" }),
    diff: "@@\n+a", added: 1, removed: 0,
  } });
  const items: Item[] = [
    { t: "user", id: "u1", text: "one" },
    edit("t1", false),
    { t: "say", id: "s1", text: "done", done: true },
    { t: "user", id: "u2", text: "two" },
    edit("t2", true),
  ];
  // With the last turn running, its files are withheld; the finished turn stays.
  const map = deliveriesByReply(items, true);
  expect(map.has("s1")).toBe(true);
  expect(map.size).toBe(1);
  // Once the turn ends the snapshot appears.
  const ended = deliveriesByReply([...items.slice(0, 4), edit("t2", false)], true);
  expect(ended.size).toBe(2);
});

it("holds the frozen card through the thinking gap, not just while a tool runs", () => {
  const edit = (id: string): Item => ({ t: "tool", id, running: false, children: [], tool: {
    name: "edit_file", readOnly: false, args: JSON.stringify({ path: "src/api.js" }),
    diff: "@@\n+a", added: 1, removed: 0,
  } });
  const items: Item[] = [
    { t: "user", id: "u1", text: "one" },
    edit("t1"),
    // The final say is still streaming (thinking) — no tool is running, but the
    // turn is not finished. Probing tool.running alone would wrongly unfreeze
    // the card here and pull it away when the next tool call starts.
    { t: "say", id: "s1", text: "thinking…", done: false },
  ];
  const thinking = deliveriesByReply(items, true, true);
  expect(thinking.size).toBe(0);
  // Once the session-level flag clears, the snapshot appears.
  const ended = deliveriesByReply(items, false, false);
  expect(ended.size).toBe(1);
});

it("preserves structured deliveries through live folding and history restoration", () => {
  const files = [{ root: "/granted", path: "report 100%.md", description: "Report" }];
  const tool = { id: "present", name: "present_files", readOnly: true, output: "done", deliveries: files };
  const live = reduce(reduce(initialState, { kind: "tool_dispatch", tool: { id: tool.id, name: tool.name, readOnly: true } }), { kind: "tool_result", tool });
  const restored = fromHistory([
    { role: "assistant", content: "", toolCalls: [{ id: tool.id, name: tool.name }] },
    { role: "tool", content: "done", toolCallId: tool.id, toolName: tool.name, deliveries: files },
  ]);
  expect([...deliveriesByReply(live.items).values()]).toEqual([files]);
  expect([...deliveriesByReply(restored.items).values()]).toEqual([files]);
  const failed = fromHistory([
    { role: "assistant", content: "", toolCalls: [{ id: tool.id, name: tool.name }] },
    { role: "tool", content: "failed", toolCallId: tool.id, toolName: tool.name, toolFailed: true, deliveries: files },
  ]);
  expect(deliveriesByReply(failed.items).size).toBe(0);
});

it("binds each finished turn's own items and files to its reply", () => {
  const edit = (id: string, path: string): Item => ({ t: "tool", id, running: false, children: [], tool: {
    name: "edit_file", readOnly: false, args: JSON.stringify({ path }),
    diff: "@@\n+a", added: 1, removed: 0,
  } });
  const items: Item[] = [
    { t: "user", id: "u1", text: "A" },
    edit("t1", "a.js"),
    { t: "say", id: "s1", text: "answer A", done: true },
    { t: "user", id: "u2", text: "B" },
    edit("t2", "b.js"),
    { t: "say", id: "s2", text: "answer B", done: true },
  ];
  const bundles = turnBundles(items);
  expect(bundles.get("s1")?.files.map((f) => f.path)).toEqual(["a.js"]);
  expect(bundles.get("s2")?.files.map((f) => f.path)).toEqual(["b.js"]);
  expect(bundles.get("s1")?.items.map((it) => it.id)).toEqual(["u1", "t1", "s1"]);
  expect(bundles.get("s2")?.items.map((it) => it.id)).toEqual(["u2", "t2", "s2"]);
});
