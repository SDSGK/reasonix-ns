// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TurnDeliveries, deliveriesOf, changeRowAbovePlan } from "./TurnDeliveries";
import type { Item } from "../state/session";

afterEach(cleanup);

const user = (): Item => ({ t: "user" } as unknown as Item);
const writerTool = (path: string, diff: string, added = 3, removed = 1): Item =>
  ({
    t: "tool",
    tool: { name: "edit_file", readOnly: false, deliveries: [{ path }], diff, added, removed },
  }) as unknown as Item;
const say = (text: string): Item => ({ t: "say", text }) as unknown as Item;
// An ordinary edit/write call: the kernel puts the path in args and the counts
// on the tool, but no `deliveries` — that field is only for present_files.
const editTool = (path: string, diff: string, added: number, removed: number): Item =>
  ({
    t: "tool",
    tool: { name: "edit_file", readOnly: false, args: JSON.stringify({ path }), diff, added, removed },
  }) as unknown as Item;

describe("deliveriesOf", () => {
  it("aggregates only the current turn's writer deliveries", () => {
    const items = [user(), writerTool("a.go", "diff-a"), user(), writerTool("b.ts", "diff-b")];
    expect(deliveriesOf(items).map((d) => d.path)).toEqual(["b.ts"]);
  });

  it("keeps the last delivery of one file", () => {
    const items = [user(), writerTool("a.go", "diff-1"), writerTool("a.go", "diff-2")];
    const out = deliveriesOf(items);
    expect(out).toHaveLength(1);
    expect(out[0].diff).toBe("diff-2");
  });

  it("does not reset the count on a steer or pending user item mid-turn", () => {
    const steer = { t: "user", steer: true, text: "also do this" } as unknown as Item;
    const pending = { t: "user", pending: true } as unknown as Item;
    const items = [user(), writerTool("a.go", "diff-a"), steer, writerTool("b.ts", "diff-b"), pending];
    expect(deliveriesOf(items).map((d) => d.path)).toEqual(["a.go", "b.ts"]);
  });

  it("leaves scratch temp files out of the current changes", () => {
    const items = [
      user(),
      editTool("$TMPDIR/probe.js", "@@ -0,0 +1 @@\n+probe", 1, 0),
      editTool("/var/folders/xx/T/reasonix-session-tmp-123/check.py", "@@ -0,0 +1 @@\n+check", 1, 0),
      writerTool("C:\\Users\\me\\AppData\\Local\\Temp\\gen.js", "diff-temp"),
      editTool("src/api/keep.js", "@@ -0,0 +1 @@\n+keep", 1, 0),
    ];
    expect(deliveriesOf(items).map((d) => d.path)).toEqual(["src/api/keep.js"]);
  });

  it("renders a frozen card bound to a finished turn", () => {
    const view = render(<TurnDeliveries items={[user(), editTool("src/a.js", "@@ -0,0 +1 @@\n+a", 1, 0)]} frozen />);
    expect(view.container.querySelector(".turndeliver[data-frozen]")).not.toBeNull();
    expect(view.container.textContent).toContain("src/a.js");
  });

  it("is empty for a turn with no deliveries", () => {
    expect(deliveriesOf([user(), say("done")])).toEqual([]);
    expect(deliveriesOf([])).toEqual([]);
  });

  it("counts ordinary edit/write calls that carry a diff but no delivery", () => {
    const items = [user(), editTool("src/api/dashboard-api.js", "@@ -0,0 +1,2 @@\n+a\n+b", 34, 0)];
    const out = deliveriesOf(items);
    expect(out.map((d) => d.path)).toEqual(["src/api/dashboard-api.js"]);
    expect(out[0].added).toBe(34);
    expect(out[0].removed).toBe(0);
  });

  it("collapses an edit and a present_files delivery of one file into one row", () => {
    const items = [user(), editTool("a.go", "@@\n+a", 1, 0), writerTool("a.go", "diff-2", 2, 1)];
    const out = deliveriesOf(items);
    expect(out).toHaveLength(1);
    expect(out[0].diff).toBe("diff-2");
  });

  it("counts a write only once it settles, not while it is still running", () => {
    const running = { t: "tool", running: true, tool: { name: "edit_file", args: '{"path":"a.go"}', diff: "@@\n+a", added: 1 } } as unknown as Item;
    const done = { ...running, running: false } as unknown as Item;
    expect(deliveriesOf([user(), running])).toEqual([]);
    expect(deliveriesOf([user(), running, done]).map((d) => d.path)).toEqual(["a.go"]);
  });

  it("never counts reads or plain shell output as changes", () => {
    const read = { t: "tool", tool: { name: "read_file", readOnly: true, args: '{"path":"a.go"}', output: "a.go" } } as unknown as Item;
    const shell = { t: "tool", tool: { name: "bash", readOnly: false, args: '{"command":"cat a.go"}', output: "+1\n-2" } } as unknown as Item;
    expect(deliveriesOf([user(), read, shell])).toEqual([]);
  });
});

describe("where the change count hovers", () => {
  it("sits above the plan when there is one in the flow tab", () => {
    expect(changeRowAbovePlan("flow", true)).toBe(true);
  });
  it("sits above the input when there is no plan or the flow tab is not shown", () => {
    expect(changeRowAbovePlan("flow", false)).toBe(false);
    expect(changeRowAbovePlan("files", true)).toBe(false);
  });
});

describe("the floating turn deliveries card above the input box", () => {
  it("shows one collapsed line, opens the file list, and the diff on click", () => {
    const items = [user(), writerTool("a.go", "diff-a", 5, 2)];
    const { container } = render(<TurnDeliveries items={items} running />);
    expect(container.querySelector(".turndeliver-head")!.textContent).toContain("1 个文件");
    // The body stays mounted so the fold can animate; data-open is the gate.
    expect(container.querySelector(".turndeliver-body")!.hasAttribute("data-open")).toBe(false);
    expect(container.querySelector(".turndeliver-diff")).toBeNull();

    fireEvent.click(container.querySelector('[data-action="deliveries.toggle"]')!);
    expect(container.querySelector(".turndeliver-body")!.hasAttribute("data-open")).toBe(true);
    const file = container.querySelector<HTMLButtonElement>('[data-action="deliveries.view"]')!;
    expect(file?.textContent).toBe("a.go");
    expect(container.textContent).toContain("+5");

    fireEvent.click(file);
    expect(container.querySelector(".turndeliver-diff")).toBeTruthy();

    fireEvent.click(container.querySelector('[data-action="deliveries.toggle"]')!);
    expect(container.querySelector(".turndeliver-body")!.hasAttribute("data-open")).toBe(false);
  });

  it("collapses on a click outside the card", () => {
    const items = [user(), writerTool("a.go", "diff-a", 5, 2)];
    const { container } = render(<TurnDeliveries items={items} running />);
    fireEvent.click(container.querySelector('[data-action="deliveries.toggle"]')!);
    expect(container.querySelector(".turndeliver-body")!.hasAttribute("data-open")).toBe(true);

    // A pointer down on anything outside the card folds it away.
    fireEvent.pointerDown(document.body);
    expect(container.querySelector(".turndeliver-body")!.hasAttribute("data-open")).toBe(false);
  });

  it("expands the diff inline under the clicked file row without a duplicate title or close button", () => {
    const items = [user(), writerTool("a.go", "diff-a"), writerTool("b.go", "diff-b")];
    const { container } = render(<TurnDeliveries items={items} running onOpenDiff={vi.fn()} />);
    fireEvent.click(container.querySelector('[data-action="deliveries.toggle"]')!);
    const inner = container.querySelector(".turndeliver-body-inner")!;
    expect(inner.firstElementChild!.classList.contains("turndeliver-list")).toBe(true);
    const rows = container.querySelectorAll('[data-action="deliveries.view"]');
    expect(container.querySelector(".turndeliver-diff-wrap")).toBeNull();
    fireEvent.click(rows[0]);
    const wrap = container.querySelector(".turndeliver-diff-wrap")!;
    expect(wrap.hasAttribute("data-open")).toBe(true);
    expect(container.querySelector(".turndeliver-diff-bar")).toBeNull();
    expect(container.querySelector(".turndeliver-diff-close")).toBeNull();
    expect(container.querySelector('[data-action="deliveries.open-in-workbench"]')).not.toBeNull();
    fireEvent.click(rows[0]);
    expect(wrap.hasAttribute("data-open")).toBe(false);
  });

  it("renders nothing when the turn changed no files", () => {
    const { container } = render(<TurnDeliveries items={[user(), say("done")]} running />);
    expect(container.querySelector(".turndeliver")).toBeNull();
  });

  it("lifts away when the turn ends, leaving the frozen card in the transcript", () => {
    const items = [user(), writerTool("a.go", "diff-a", 5, 2)];
    const { container, rerender } = render(<TurnDeliveries items={items} running />);
    expect(container.querySelector(".turndeliver")).not.toBeNull();
    // Turn done: the floating card goes away. The same files are now carried
    // by deliveriesByReply in the transcript (covered in document/deliveries).
    rerender(<TurnDeliveries items={items} running={false} />);
    expect(container.querySelector(".turndeliver")).toBeNull();
  });
});

describe("floating change card vs expanded plan and notices", () => {
  it("hides the card while the plan is expanded or a notice is visible", () => {
    const cssMap = import.meta.glob("../styles/turndeliver.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const css = cssMap["../styles/turndeliver.css"]!;
    expect(css).toMatch(/\.compose:has\(> \.studio-todo\[data-open\]\) \.turndeliver,\s*\.compose:has\(> \.composenotes:not\(:empty\)\) \.turndeliver,\s*body:has\(\.toasts\) \.turndeliver \{ display: none; \}/);
    expect(css).toMatch(/\.compose:has\(> \.studio-todo\[data-open\]\) \.studio-todo \{ border-top:/);
    expect(css).toMatch(/\.compose:has\(> \.studio-todo\) \.turndeliver \{ bottom: calc\(100% \+ var\(--todo-offset, 40px\)\); \}/);
    const notes = import.meta.glob("../design/notices.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    expect(notes["../design/notices.css"]!).toMatch(/\.composenotes \{[^}]*z-index: 12;/);
  });
});

