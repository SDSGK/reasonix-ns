// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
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

function Panel({ scope = "test" }: { scope?: string }) {
  const session = useSideSession(new MockPort() as unknown as AgentPort);
  return <SidePanel session={session} scope={scope} onClose={() => {}} />;
}

const panel = () => screen.getByRole("complementary", { name: "辅助会话" });
const collapse = () => screen.getByRole("button", { name: "收起辅助会话" });

it("says it is folded, so the stylesheet can fold it", async () => {
  render(<Panel />);
  expect(panel().hasAttribute("data-collapsed")).toBe(false);
  await userEvent.click(collapse());
  expect(panel().hasAttribute("data-collapsed")).toBe(true);
  await userEvent.click(screen.getByRole("button", { name: "展开辅助会话" }));
  expect(panel().hasAttribute("data-collapsed")).toBe(false);
});

it("brings the content in only when it is unfolded by hand", async () => {
  render(<Panel />);
  // A panel that has just opened is arriving whole; its content with it.
  expect(panel().hasAttribute("data-entering")).toBe(false);
  await userEvent.click(collapse());
  await userEvent.click(screen.getByRole("button", { name: "展开辅助会话" }));
  expect(panel().hasAttribute("data-entering")).toBe(true);
  // The entrance is a moment, not a state the panel stays in.
  await new Promise((r) => setTimeout(r, 450));
  expect(panel().hasAttribute("data-entering")).toBe(false);
});

it("does not wait for a transition while the corner is being dragged", () => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, right: 900, bottom: 700, width: 900, height: 700,
    toJSON: () => ({}),
  } as DOMRect);
  render(<Panel />);
  const handle = screen.getByRole("separator", { name: "调整辅助会话大小" });
  fireEvent.pointerDown(handle, { clientX: 400, clientY: 400 });
  expect(panel().hasAttribute("data-resizing")).toBe(true);
  fireEvent.pointerMove(window, { clientX: 300, clientY: 500 });
  fireEvent.pointerUp(window);
  expect(panel().hasAttribute("data-resizing")).toBe(false);
});
