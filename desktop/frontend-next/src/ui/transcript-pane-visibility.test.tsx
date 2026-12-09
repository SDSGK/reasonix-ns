// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import "./testkit";
import { Transcript } from "./Transcript";
import { PaneShown } from "./shown";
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
const same = { entering: [] as string[], onEntered: () => {}, waiting: {}, onExtInvoke: () => {}, checkpoints: new Map(), onOpenProject: () => {}, onKeepHere: () => {}, takeovers: {} };

// A transcript needs a real scroll container: the observer is built against
// it, and a container that does not exist means no observer at all.
function Harness({ items, revision, visible }: { items: Item[]; revision: number; visible: boolean }) {
  const scroll = useRef<HTMLDivElement>(null);
  return (
    <PaneShown.Provider value={visible}>
      <div ref={scroll} data-scroll="true">
        <Transcript items={items} {...same} scroll={scroll} revision={revision} hidden={false} focus={null} onApprove={noop} onFullAccess={noop} onPlan={noop} onAnswer={noop} onForget={noop}
          onExtSubmit={noop} onPrepareRewind={noop} onCommitRewind={noop} onPrepareFileRevert={noop} onCommitFileRevert={noop} needsProject={false} />
      </div>
    </PaneShown.Provider>
  );
}

const say = (id: string): Item => ({ t: "say", id, text: "answer", done: true });
const user = (id: string, turn: number): Item => ({ t: "user", id, text: "question", authoredTurn: turn, msgIndex: turn * 2 });
const squash = (id: string, messages = 8): Item => ({ t: "compaction", id, c: { messages }, done: true });

// Three compactions, so the fold has a stretch to fold: the fold starts at
// the second-latest one, and only then is there something behind the bar.
const long: Item[] = [
  user("u0", 0), say("s0"), squash("c1"),
  user("u1", 1), say("s1"), squash("c2"),
  user("u2", 2), say("s2"), squash("c3"),
];

const nodeOf = (root: HTMLElement, id: string) => root.querySelector(`[data-card="${id}"]`);

/** An observer that reports what it is told, and remembers what it watched so
 *  the test can move the world under it the way a browser does. */
class Lens {
  readonly watched = new Set<Element>();
  readonly seen: Element[] = [];
  live = true;
  constructor(private readonly fn: IntersectionObserverCallback, readonly rootMargin = "") {}
  observe(el: Element) {
    this.watched.add(el);
    this.seen.push(el);
    this.fn([{ isIntersecting: true, target: el } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
  unobserve(el: Element) {
    this.watched.delete(el);
  }
  disconnect() {
    this.watched.clear();
    this.live = false;
  }
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
  /** What a browser reports for a subtree that is not being rendered: no
   *  boxes, so nothing intersects it. */
  far() {
    if (!this.live) return;
    for (const el of this.watched) this.fn([{ isIntersecting: false, target: el } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
}

/** The observer that measures the blocks, as opposed to the one that watches
 *  the end of the flow for the follow. */
const blockLens = () => lenses.filter((l) => l.rootMargin === "200% 0px");

let lenses: Lens[] = [];
const Real = globalThis.IntersectionObserver;

beforeEach(() => {
  lenses = [];
  globalThis.IntersectionObserver = class extends (Real as { new (cb: IntersectionObserverCallback): IntersectionObserver }) {
    constructor(cb: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      super(cb);
      const lens = new Lens(cb, options?.rootMargin ?? "");
      lenses.push(lens);
      return lens as unknown as IntersectionObserver;
    }
  } as unknown as typeof IntersectionObserver;
});

afterEach(() => {
  globalThis.IntersectionObserver = Real;
});

describe("a pane that is not on screen", () => {
  it("is not measured while it is off", () => {
    const { rerender } = render(<Harness items={long} revision={1} visible={false} />);
    expect(blockLens()).toHaveLength(0);
    rerender(<Harness items={long} revision={1} visible={true} />);
    expect(blockLens().length).toBeGreaterThan(0);
  });

  it("keeps its cards when the reader comes back", () => {
    const { container, rerender } = render(<Harness items={long} revision={1} visible={true} />);
    const before = nodeOf(container, "s2");
    expect(before).toBeTruthy();

    // Another window takes over: the pane is no longer rendered, so the
    // browser reports everything in it as far away.
    rerender(<Harness items={long} revision={1} visible={false} />);
    for (const lens of lenses) lens.far();
    rerender(<Harness items={long} revision={1} visible={true} />);

    expect(nodeOf(container, "s2")).toBe(before);
  });
});

describe("a conversation that was unfolded", () => {
  it("folds itself closed when the reader comes back to the pane", () => {
    const { container, rerender } = render(<Harness items={long} revision={1} visible={true} />);
    const bar = container.querySelector(".fold-earlier") as HTMLButtonElement;
    expect(bar).toBeTruthy();
    expect(bar.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(bar);
    expect(container.querySelector(".fold-earlier")?.getAttribute("aria-expanded")).toBe("true");
    expect(nodeOf(container, "s0")).toBeTruthy();

    // Another window takes over, and the reader comes back.
    rerender(<Harness items={long} revision={1} visible={false} />);
    rerender(<Harness items={long} revision={1} visible={true} />);

    expect(container.querySelector(".fold-earlier")?.getAttribute("aria-expanded")).toBe("false");
    expect(nodeOf(container, "s0")).toBeNull();
  });
});
