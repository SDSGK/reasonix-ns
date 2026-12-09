// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "./testkit";
import { Transcript } from "./Transcript";
import type { Item } from "../state/session";

// The card is a plain element so the test can hold on to the node React made
// for it. A card that stays on screen must keep that exact node: a remount
// takes it out of the document and puts it back, which the reader sees as the
// transcript going blank and returning.
vi.mock("./cards/SayCard", () => ({
  SayCard: ({ item }: { item: { id: string } }) => <div data-card={item.id} />,
}));

afterEach(cleanup);

const noop = async () => undefined as never;
const same = { entering: [] as string[], onEntered: () => {}, waiting: {}, scroll: { current: null }, onExtInvoke: () => {}, checkpoints: new Map(), onOpenProject: () => {}, onKeepHere: () => {}, takeovers: {} };

const view = (items: Item[], revision: number) => (
  <Transcript items={items} {...same} revision={revision} hidden={false} focus={null} onApprove={noop} onFullAccess={noop} onPlan={noop} onAnswer={noop} onForget={noop}
    onExtSubmit={noop} onPrepareRewind={noop} onCommitRewind={noop} onPrepareFileRevert={noop} onCommitFileRevert={noop} needsProject={false} />
);

const turn = (n: number): Item[] => Array.from({ length: n }, (_, i): Item[] => [
  { t: "user", id: `u${i}`, text: "question" },
  { t: "say", id: `s${i}`, text: "answer", done: true },
]).flat();

const nodeOf = (root: HTMLElement, id: string) => root.querySelector(`[data-card="${id}"]`);

describe("a card that stays on screen keeps its node", () => {
  it("keeps settled cards mounted when a tool call lands and the revision moves", () => {
    const early = turn(40);
    const tool: Item = { t: "tool", id: "t1", tool: { id: "t1", name: "bash", args: "{}", output: "done", readOnly: false }, running: false, children: [] };
    const { container, rerender } = render(view([...early, tool], 1));
    const before = nodeOf(container, "s20");
    expect(before).toBeTruthy();

    rerender(view([...early, { ...tool, running: true } as Item], 2));

    expect(nodeOf(container, "s20")).toBe(before);
  });

  it("keeps settled cards mounted while the tail streams", () => {
    const early = turn(40);
    const tail = (text: string): Item => ({ t: "say", id: "live", text, done: false });
    const { container, rerender } = render(view([...early, tail("x")], 1));
    const before = nodeOf(container, "s20");
    for (let i = 0; i < 10; i++) rerender(view([...early, tail("x".repeat(i + 2))], 1));
    expect(nodeOf(container, "s20")).toBe(before);
  });
});
