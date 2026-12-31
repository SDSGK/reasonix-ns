import type { Item } from "../../state/session";
import type { DeliveredFile } from "../../port/workspace";
import { filesOfTool, mergeDelivered } from "../deliveryFiles";
import { opensTurn } from "../blocks";

export interface TurnBundle {
  /** All items of this turn, so the frozen card can recompute its own list. */
  items: Item[];
  files: DeliveredFile[];
}

/** Group the files each finished turn delivered, keyed by the reply they sit
 *  under. Ordinary edit/write calls count alongside present_files, so a turn
 *  that changed files but never called present_files still leaves a snapshot.
 *
 *  When `skipRunningTurn` is set, the last turn is dropped if it is still in
 *  flight: while a turn is running its changes are shown by the floating card
 *  above the input, and only become this frozen snapshot once the turn ends.
 *
 *  `turnRunning` is the session-level truth for whether the turn is still in
 *  flight. When supplied it takes precedence over the tool-level `running`
 *  probe: a turn spends long stretches thinking (no tool running) between two
 *  tool calls, and probing tools alone would flash the frozen card on during
 *  that gap and pull it away when the next call starts. */
export function turnBundles(items: Item[], skipRunningTurn = false, turnRunning?: boolean): Map<string, TurnBundle> {
  const out = new Map<string, TurnBundle>();
  let lastTurn = -1;
  for (let i = 0; i < items.length; i++) if (opensTurn(items[i])) lastTurn = i;
  const runningLast = skipRunningTurn && lastTurn >= 0 && (
    turnRunning === undefined
      ? items.slice(lastTurn).some((it) => it.t === "tool" && it.running)
      : turnRunning
  );

  let files = new Map<string, DeliveredFile>();
  let turnItems: Item[] = [];
  let anchor = "", call = "";
  const flush = (turnStart: number) => {
    if (runningLast && turnStart === lastTurn) {
      files = new Map(); turnItems = []; anchor = ""; call = ""; return;
    }
    if (files.size && (anchor || call)) out.set(anchor || call, { items: turnItems, files: [...files.values()] });
    files = new Map(); turnItems = []; anchor = ""; call = "";
  };
  let turnStart = -1;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (opensTurn(item)) { flush(turnStart); turnStart = i; }
    turnItems.push(item);
    if (item.t === "say" && item.text) anchor = item.id;
    if (item.t === "tool" && !item.running && !item.tool.err) {
      const delivered = filesOfTool(item.tool);
      if (delivered.length) {
        call = item.id;
        const snapshot = !!item.tool.deliveries?.length;
        for (const file of delivered) {
          const key = JSON.stringify([file.root ?? "", file.path]);
          files.set(key, mergeDelivered(files.get(key), file, snapshot));
        }
      }
    }
  }
  flush(turnStart);
  return out;
}

export function deliveriesByReply(items: Item[], skipRunningTurn = false, turnRunning?: boolean): Map<string, DeliveredFile[]> {
  const out = new Map<string, DeliveredFile[]>();
  for (const [key, bundle] of turnBundles(items, skipRunningTurn, turnRunning)) out.set(key, bundle.files);
  return out;
}
