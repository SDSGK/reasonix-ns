import type { Item, SessionState } from "./session_types";
import type { Tool } from "../port/wire";
import { nextId } from "./ids";

// How a tool call is drawn. Folding, nesting and replacing cards is all this
// module does, and none of it is a record of what ran — the executions beside
// it hold that, so a new collapse rule here cannot reach a runtime fact.

// The wire omits `partial: false`, so spreading a full dispatch over the
// streaming placeholder would leave its flag standing and every dispatched call
// would read as one that never started. Merging through here is what lets
// sealTurn tell the two apart.
const merge = (prev: Tool, next: Tool): Tool => ({ ...prev, ...next, partial: next.partial ?? false });

// The kernel's reserved ToolProgress channels for a child's live preview. They
// describe the child, never the call that spawned it, so they are kept apart
// from the call's card: folding one in renames it and reopens it.
export const SUBAGENT_PROGRESS_PREFIX = "reasonix.subagent.";
export const isSubagentProgress = (name: string | undefined): boolean => !!name?.startsWith(SUBAGENT_PROGRESS_PREFIX);
const TERMINAL = new Set(["completed", "failed", "cancelled"]);
// A run that waits names its wait: queued:slots, queued:writers, queued:claim.
// The plain "queued" is what it falls back to when the cause is not one of them.
export const QUEUED_PREFIX = "queued";
export function notePhase(phases: Record<string, string>, tool: Tool): Record<string, string> {
  if (tool.name !== SUBAGENT_PROGRESS_PREFIX + "status" || !tool.id) return phases;
  return { ...phases, [tool.id]: tool.output ?? "" };
}
/** Whether a child is waiting for a slot, and what waits it. A run that was
 *  merely dispatched is not waiting for anything yet, so it is not queued.
 *  The reason is empty when the kernel named none. */
export const subagentQueued = (phase: string | undefined): string | undefined => {
  if (!phase) return undefined;
  if (phase === QUEUED_PREFIX) return "";
  if (!phase.startsWith(QUEUED_PREFIX + ":")) return undefined;
  return phase.slice(QUEUED_PREFIX.length + 1);
};
/** The kernel says a run is waiting, and what waits it. It is written onto the
 *  call it belongs to, so a reader of a card sees a run that waits rather
 *  than one that works and happens to say nothing. */
export function noteQueued(items: Item[], tool: Tool): Item[] {
  if (tool.name !== SUBAGENT_PROGRESS_PREFIX + "status" || !tool.id) return items;
  const cause = subagentQueued(tool.output);
  let changed = false;
  const next = items.map((i) => {
    if (i.t !== "tool") return i;
    if (i.tool.id === tool.id) {
      if (i.tool.queued === cause) return i;
      changed = true;
      return { ...i, tool: { ...i.tool, queued: cause } };
    }
    const kids = i.children.map((c) => (c.id === tool.id ? { ...c, queued: cause } : c));
    if (kids.some((c, k) => c !== i.children[k])) {
      changed = true;
      return { ...i, children: kids };
    }
    return i;
  });
  return changed ? next : items;
}
/** The kernel names, on a child's status events, the model and effort its run started
 *  with. That is what ran, so it replaces the dispatch-time reading on the card the
 *  child belongs to, at the top level or nested in a batch. */
export function noteRan(items: Item[], tool: Tool): Item[] {
  const ran = tool.profile;
  if (tool.name !== SUBAGENT_PROGRESS_PREFIX + "status" || !tool.id || !ran?.model) return items;
  const patch = (c: Tool): Tool => (c.profile?.model === ran.model && c.profile?.effort === ran.effort ? c : { ...c, profile: { ...c.profile, model: ran.model, effort: ran.effort } });
  let changed = false;
  const next = items.map((i) => {
    if (i.t !== "tool") return i;
    if (i.tool.id === tool.id) {
      const tool2 = patch(i.tool);
      changed ||= tool2 !== i.tool;
      return tool2 === i.tool ? i : { ...i, tool: tool2 };
    }
    const kids = i.children.map((c) => (c.id === tool.id ? patch(c) : c));
    if (kids.some((c, k) => c !== i.children[k])) {
      changed = true;
      return { ...i, children: kids };
    }
    return i;
  });
  return changed ? next : items;
}

// One workspace fans every session's events to every window: a child's progress
// is folded only by the window that recorded the call which spawned it.
function applySubagent(s: SessionState, tool: Tool): SessionState {
  return { ...s, subagentPhase: notePhase(s.subagentPhase, tool), items: noteQueued(noteRan(s.items, tool), tool) };
}

// A frame can outrun its own dispatch, so one whose call is not recorded yet is
// held rather than dropped, and the hold is bounded both ways: a window that
// will never own the call must not grow for as long as it listens.
const HELD_PER_CALL = 8;
const HELD_CALLS = 32;

export function subagentProgress(s: SessionState, tool: Tool): SessionState {
  const parent = tool.parentId;
  if (!parent || s.executions[parent]) return applySubagent(s, tool);
  const held = { ...(s.subagentHeld ?? {}), [parent]: [...(s.subagentHeld?.[parent] ?? []), tool].slice(-HELD_PER_CALL) };
  const ids = Object.keys(held);
  for (const gone of ids.slice(0, Math.max(0, ids.length - HELD_CALLS))) delete held[gone];
  return { ...s, subagentHeld: held };
}

// Frames held for a call this window has now recorded are applied, in order.
export function releaseHeld(s: SessionState): SessionState {
  const held = s.subagentHeld;
  if (!held || !Object.keys(held).some((id) => s.executions[id])) return s;
  let next = s;
  const left: Record<string, Tool[]> = {};
  for (const [id, frames] of Object.entries(held)) {
    if (!s.executions[id]) { left[id] = frames; continue; }
    for (const tool of frames) next = applySubagent(next, tool);
  }
  return { ...next, subagentHeld: Object.keys(left).length > 0 ? left : undefined };
}

/** A child is working until its tracker says otherwise. */
export const subagentLive = (phase: string | undefined): boolean => !!phase && !TERMINAL.has(phase);

export function foldTool(items: Item[], tool: Tool, running: boolean): Item[] {
  // A subagent's calls carry parentId; they belong inside the task that spawned
  // them, not as siblings in the main flow. A fleet worker's parent is itself a
  // child card, so the owning card is the one that holds the parent as a child.
  if (tool.parentId) {
    const at = items.findIndex(
      (i) => i.t === "tool" && (i.tool.id === tool.parentId || i.children.some((c) => c.id === tool.parentId)),
    );
    if (at >= 0) {
      const parent = items[at] as Extract<Item, { t: "tool" }>;
      const kids = parent.children.slice();
      const k = kids.findIndex((c) => c.id === tool.id);
      if (k >= 0) kids[k] = merge(kids[k], tool);
      else kids.push({ ...tool, partial: tool.partial ?? false });
      const next = items.slice();
      next[at] = { ...parent, children: kids };
      return next;
    }
  }
  const key = tool.id;
  if (key) {
    const at = items.findIndex((i) => i.t === "tool" && i.tool.id === key);
    if (at >= 0) {
      const prev = items[at] as Extract<Item, { t: "tool" }>;
      const next = items.slice();
      next[at] = { ...prev, tool: merge(prev.tool, tool), running };
      if (!running) delete (next[at] as { omitted?: number }).omitted;
      return next;
    }
  }
  return [...items, { t: "tool", id: nextId(), tool: { ...tool, partial: tool.partial ?? false }, running, children: [] }];
}

/** How much of a running tool's output the page keeps: the end of it. The result
 *  that closes the call replaces it with what the kernel bounded for the model. */
export const PROGRESS_TAIL = 64 * 1024;

// A progress frame is the call's id and its newest chunk of output; nothing else
// on it describes the call, so it lands on the card as more output, and only the
// last PROGRESS_TAIL of it stays.
export function foldProgress(items: Item[], tool: Tool): Item[] {
  const at = tool.id ? items.findIndex((i) => i.t === "tool" && i.tool.id === tool.id) : -1;
  if (at < 0) return foldTool(items, tool, true);
  const prev = items[at] as Extract<Item, { t: "tool" }>;
  const joined = (prev.tool.output ?? "") + (tool.output ?? "");
  let cut = Math.max(0, joined.length - PROGRESS_TAIL);
  // A cut between the halves of a surrogate pair would start the tail on half a character.
  if (cut > 0 && cut < joined.length && joined.charCodeAt(cut) >= 0xdc00 && joined.charCodeAt(cut) <= 0xdfff) cut++;
  const next = items.slice();
  next[at] = { ...prev, tool: { ...prev.tool, output: cut > 0 ? joined.slice(cut) : joined }, running: true, ...(cut > 0 ? { omitted: (prev.omitted ?? 0) + cut } : {}) };
  return next;
}

// dropTool removes the dispatch row a specialised card replaces, so the same
// call is not shown twice once its result arrives.
export function dropTool(items: Item[], id?: string): Item[] {
  if (!id) return items;
  return items.filter((i) => !(i.t === "tool" && i.tool.id === id));
}

// read_file is the most-called tool by a wide margin — 96 calls across a sample
// of recent sessions, against 47 for bash. One card each is the noise the spec
// collapses into a single manifest. Merging happens here rather than at render
// time so each card keeps a stable identity and stays memoised.
// The spec's manifest is one step for a whole run of lookups, not for reads
// alone: its own fixture folds grep and glob rows in beside the files. A group
// still has to be anchored by a read — a lone grep is better served by its own
// excerpt list than by a row that says only how many times it matched.
const LOOKUP = new Set(["read_file", "grep", "glob", "ls"]);

const lookup = (i: Item | undefined) =>
  i?.t === "tool" && !i.running && LOOKUP.has(i.tool.name) && i.children.length === 0;

const toolOf = (i: Item) => (i as Extract<Item, { t: "tool" }>).tool;

// foldLastRead folds the item just appended into the one before it, in place,
// and says whether it did. Rebuilding a whole transcript calls it once per item,
// so it must not copy the list it is folding.
export function foldLastRead(items: Item[]): boolean {
  const n = items.length;
  const last = items[n - 1];
  if (!lookup(last)) return false;
  const tool = toolOf(last);
  const prev = items[n - 2];
  if (prev?.t === "reads") {
    items[n - 2] = { ...prev, tools: [...prev.tools, tool] };
    items.length = n - 1;
    return true;
  }
  if (lookup(prev) && (tool.name === "read_file" || toolOf(prev).name === "read_file")) {
    items[n - 2] = { t: "reads", id: prev.id, tools: [toolOf(prev), tool] };
    items.length = n - 1;
    return true;
  }
  return false;
}

export function mergeReads(items: Item[]): Item[] {
  const next = items.slice();
  return foldLastRead(next) ? next : items;
}

export function foldHistoryItems(items: Item[]): Item[] {
  const out: Item[] = [];
  for (const item of items) {
    const prev = out[out.length - 1];
    if (lookup(item) && prev?.t === "reads") { prev.tools.push(toolOf(item)); continue; }
    if (lookup(item) && lookup(prev) && (toolOf(item).name === "read_file" || toolOf(prev).name === "read_file")) {
      out[out.length - 1] = { t: "reads", id: prev.id, tools: [toolOf(prev), toolOf(item)] };
      continue;
    }
    out.push(item.t === "reads" ? { ...item, tools: [...item.tools] } : item);
  }
  return out;
}
