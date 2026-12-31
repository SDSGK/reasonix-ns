import type { DeliveredFile } from "../port/workspace";
import type { Tool } from "../port/wire";
import type { Item } from "../state/session";

// Both the floating "this turn" card and the delivery cards in the transcript
// answer the same question — what files did a writer call change — so the
// extraction lives here and neither copy can drift from the other. A change is
// either a present_files delivery or an ordinary edit_file/write_file call
// carrying a path in args and a diff/count on the tool. Reads and shell output
// that merely looks like a diff never count.

/** The path a writer call acted on. edit_file/write_file carry it in args;
 *  present_files names it in its delivery. */
export function writtenPath(tool: Tool): string {
  try {
    const args: unknown = JSON.parse(tool.args ?? "");
    if (args && typeof args === "object") {
      for (const key of ["path", "file_path", "filename", "file"]) {
        const value = (args as Record<string, unknown>)[key];
        if (typeof value === "string" && value) return value;
      }
    }
  } catch {
    // args that do not parse carry no path.
  }
  return "";
}

/** The line counts a write reports, falling back to the diff's own +/- lines. */
export function writeCounts(tool: Tool): { added?: number; removed?: number } {
  const lines = tool.diff?.split("\n") ?? [];
  const added = tool.added ?? lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
  const removed = tool.removed ?? lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).length;
  if (tool.added === undefined && tool.removed === undefined && !tool.diff) return {};
  if (added === 0 && removed === 0 && !tool.diff) return {};
  return { added, removed };
}

/** Scratch files live under $TMPDIR / the system temp dir and are deleted when
 *  the session ends. They are not part of the current changes, so they never
 *  belong in a delivery card's file list. */
export function isScratchPath(path: string): boolean {
  const p = path.trim().replace(/\\/g, "/");
  if (/^(?:\$(?:\{?(?:TMPDIR|TMP|TEMP)\}?)|%(?:TMPDIR|TMP|TEMP)%)(?:\/|$)/i.test(p)) return true;
  if (/(?:^|\/)reasonix-session-tmp-[^/]+(?:\/|$)/i.test(p)) return true;
  return /(?:^|\/)(?:tmp|temp)(?:\/|$)/i.test(p);
}

/** The DeliveredFile records a single tool item represents. present_files can
 *  name several files; an edit/write names one through its args. */
export function filesOfTool(tool: Tool): DeliveredFile[] {
  if (tool.deliveries?.length) {
    return tool.deliveries.filter((d) => !isScratchPath(d.path)).map((d) => ({
      ...d,
      added: tool.added ?? d.added,
      removed: tool.removed ?? d.removed,
      diff: tool.diff ?? d.diff,
    }));
  }
  if (tool.readOnly || (!tool.diff && tool.added === undefined && tool.removed === undefined)) return [];
  const path = writtenPath(tool);
  if (!path || isScratchPath(path)) return [];
  const counts = writeCounts(tool);
  return [{ path, ...counts, diff: tool.diff }];
}

/** Folds a later record of one path into what a turn (or a transcript
 *  snapshot) already collected. Repeated edit/write calls each report only
 *  their own diff, so their counts add up and their hunks stack — the card
 *  shows the whole turn's change, not the last call's share. A delivery
 *  snapshot (present_files / bash) already states the whole change so far, so
 *  when it carries numbers it replaces the earlier record instead of doubling
 *  them. */
export function mergeDelivered(prev: DeliveredFile | undefined, next: DeliveredFile, snapshot: boolean): DeliveredFile {
  if (!prev) return { ...next };
  const counted = next.diff !== undefined || next.added !== undefined || next.removed !== undefined;
  if (snapshot && counted) return { ...next, description: next.description ?? prev.description };
  return {
    ...prev,
    ...next,
    description: next.description ?? prev.description,
    added: sumCount(prev.added, next.added),
    removed: sumCount(prev.removed, next.removed),
    diff: stackDiffs(prev.diff, next.diff),
  };
}

function sumCount(a?: number, b?: number): number | undefined {
  return a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
}

// A diff arrives with its own ---/+++ header. Stacked edits of one file keep
// the first header and drop the repeats, so the reader sees one file section
// with every hunk rather than a section per call.
function stackDiffs(first?: string, next?: string): string | undefined {
  if (!first) return next;
  if (!next) return first;
  const body = next.replace(/^(?:diff --git [^\n]*\n)?--- [^\n]*\n\+\+\+ [^\n]*\n/, "");
  return `${first.replace(/\n+$/, "")}\n${body}`;
}

/** Whether a tool item changed at least one file (used to decide if a turn
 *  produced a delivery snapshot). */
export function toolChangedFile(item: Item): boolean {
  return item.t === "tool" && !item.running && filesOfTool(item.tool).length > 0;
}
