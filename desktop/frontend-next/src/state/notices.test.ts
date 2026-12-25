import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearNotices,
  dismissNotice,
  emitNotice,
  MAX_PER_SLOT,
  readNoticeSources,
  readNotices,
  readNoticesIn,
  registerNoticeSource,
  subscribeNotices,
} from "./notices";
import { clearToasts, pushNote, pushOffer, pushToast, readToasts } from "./toasts";

beforeEach(() => clearNotices());

describe("the single notice centre", () => {
  it("deduplicates by text within a slot and keeps slots independent", () => {
    expect(emitNotice({ text: "saved", slot: "corner" })).not.toBeNull();
    expect(emitNotice({ text: "  saved  ", slot: "corner" })).toBeNull();
    expect(emitNotice({ text: "saved", slot: "composer" })).not.toBeNull();
    expect(readNoticesIn("corner")).toHaveLength(1);
    expect(readNoticesIn("composer")).toHaveLength(1);
    expect(readNotices()).toHaveLength(2);
  });

  it("caps each slot without evicting the other slot", () => {
    for (let i = 0; i < MAX_PER_SLOT.corner + 2; i++) emitNotice({ text: `corner ${i}`, slot: "corner" });
    emitNotice({ text: "composer 0", slot: "composer" });
    expect(readNoticesIn("corner").map((n) => n.text)).toEqual(["corner 2", "corner 3", "corner 4"]);
    expect(readNoticesIn("composer").map((n) => n.text)).toEqual(["composer 0"]);
  });

  it("notifies subscribers and keeps per-slot snapshots stable between publishes", () => {
    const listener = vi.fn();
    const stop = subscribeNotices(listener);
    const before = readNoticesIn("corner");
    emitNotice({ text: "one", slot: "composer" });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(readNoticesIn("corner")).toBe(before);
    const id = emitNotice({ text: "two", slot: "corner" });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(readNoticesIn("corner").map((n) => n.id)).toEqual([id]);
    stop();
    dismissNotice(id!);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("clears one slot at a time", () => {
    emitNotice({ text: "corner", slot: "corner" });
    emitNotice({ text: "composer", slot: "composer" });
    clearNotices("corner");
    expect(readNoticesIn("corner")).toEqual([]);
    expect(readNoticesIn("composer")).toHaveLength(1);
  });

  it("routes the old corner helpers through the same centre", () => {
    pushToast("failed");
    pushNote("done");
    const run = vi.fn();
    pushOffer("offer", { label: "Go", run });
    expect(readToasts().map((n) => n.tone)).toEqual(["error", "note", "note"]);
    expect(readToasts()[2].action?.label).toBe("Go");
    expect(readNoticesIn("composer")).toEqual([]);
    clearToasts();
    expect(readToasts()).toEqual([]);
  });

  it("subscribes live component sources by slot and removes them on dispose", () => {
    const listener = vi.fn();
    const stop = subscribeNotices(listener);
    const offA = registerNoticeSource({ id: "a", slot: "composer", order: 2, node: "A" });
    const offB = registerNoticeSource({ id: "b", slot: "composer", order: 1, node: "B" });
    const offC = registerNoticeSource({ id: "c", slot: "corner", order: 0, node: "C" });
    expect(readNoticeSources("composer").map((s) => s.id)).toEqual(["b", "a"]);
    expect(readNoticeSources("corner").map((s) => s.id)).toEqual(["c"]);
    const before = readNoticeSources("composer");
    emitNotice({ text: "push", slot: "corner" });
    expect(readNoticeSources("composer")).toBe(before);
    offA();
    offB();
    offC();
    expect(readNoticeSources("composer")).toEqual([]);
    expect(readNoticeSources("corner")).toEqual([]);
    stop();
  });
});
