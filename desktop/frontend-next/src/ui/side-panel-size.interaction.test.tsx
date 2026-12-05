// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "./testkit";
import { SidePanel } from "./SidePanel";
import { useSideSession } from "./sidesession";
import { MockPort } from "../port/mock";
import type { AgentPort } from "../port/port";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

// jsdom lays nothing out, so the room the panel floats in has to be told:
// a panel that covers the conversation may not grow past it.
function room(width: number, height: number) {
  const rect = {
    x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height,
    toJSON: () => ({}),
  } as DOMRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(rect);
}

function Panel({ scope }: { scope: string }) {
  const session = useSideSession(new MockPort() as unknown as AgentPort);
  return <SidePanel session={session} scope={scope} onClose={() => {}} />;
}

function draw(scope = "test") {
  return render(<Panel scope={scope} />);
}

const panel = () => screen.getByRole("complementary", { name: "辅助会话" });

/** The size the panel is drawn at, as the stylesheet is told it. */
function size() {
  const style = panel().style;
  return {
    w: Number.parseFloat(style.getPropertyValue("--side-panel-w")),
    h: Number.parseFloat(style.getPropertyValue("--side-panel-h")),
  };
}

const handle = () => screen.getByRole("separator", { name: "调整辅助会话大小" });

/** Drag the corner the panel grows from: left widens it, down deepens it. */
function drag(dx: number, dy: number) {
  fireEvent.pointerDown(handle(), { clientX: 400, clientY: 400 });
  fireEvent.pointerMove(window, { clientX: 400 + dx, clientY: 400 + dy });
  fireEvent.pointerUp(window);
}

describe("the side panel's size", () => {
  it("grows from the corner it floats over, and keeps the size it was left at", () => {
    room(900, 700);
    draw();
    expect(size()).toEqual({ w: 420, h: 460 });
    drag(-100, 100);
    expect(size()).toEqual({ w: 520, h: 560 });
    // The size is remembered, so the panel opens the way it was left.
    expect(JSON.parse(localStorage.getItem("rx-side-size:test") ?? "{}")).toEqual({ w: 520, h: 560 });
  });

  it("remembers the size per conversation", () => {
    room(900, 700);
    draw("one");
    drag(-100, 0);
    expect(JSON.parse(localStorage.getItem("rx-side-size:one") ?? "{}")).toEqual({ w: 520, h: 460 });
    cleanup();
    draw("two");
    expect(size()).toEqual({ w: 420, h: 460 });
  });

  it("does not shrink past the smallest size a person can still read", () => {
    room(900, 700);
    draw();
    drag(1000, -1000);
    expect(size()).toEqual({ w: 320, h: 240 });
  });

  it("does not grow past the room it floats in", () => {
    room(600, 400);
    draw();
    drag(-1000, 1000);
    // The room is 600 by 400, and the panel keeps a margin inside it.
    expect(size()).toEqual({ w: 576, h: 376 });
  });

  it("grows as wide as the room it floats in, without a ceiling of its own", () => {
    room(2000, 1800);
    draw();
    drag(-1000, 1000);
    // The width is the room's to give: the panel may cover the whole
    // conversation. Its height still stops where it is worth having.
    expect(size()).toEqual({ w: 1420, h: 720 });
  });

  it("keeps the width it was left at, past the old ceiling", () => {
    room(2000, 1800);
    draw();
    drag(-1000, 0);
    cleanup();
    draw();
    expect(size().w).toBe(1420);
  });

  it("has no handle to drag while it is collapsed", () => {
    room(900, 700);
    draw();
    fireEvent.click(screen.getByRole("button", { name: "收起辅助会话" }));
    expect(screen.queryByRole("separator", { name: "调整辅助会话大小" })).toBeNull();
  });
});
