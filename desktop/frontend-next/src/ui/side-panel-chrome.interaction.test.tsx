// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { SidePanel } from "./SidePanel";
import { useSideSession } from "./sidesession";
import { MockPort } from "../port/mock";
import type { AgentPort } from "../port/port";

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
});

function Panel() {
  const session = useSideSession(new MockPort() as unknown as AgentPort);
  return <SidePanel session={session} scope="test" onClose={() => {}} />;
}

function draw() {
  return render(<Panel />);
}

function select(text: string) {
  const host = document.createElement("p");
  host.textContent = text;
  document.body.appendChild(host);
  const range = document.createRange();
  range.selectNodeContents(host);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  return host;
}

const header = () => screen.getByRole("complementary", { name: "辅助会话" }).querySelector("header")!;
const footer = () => screen.getByRole("complementary", { name: "辅助会话" }).querySelector("footer")!;

describe("the side panel's header", () => {
  it("says only that it is read-only", () => {
    draw();
    const badges = [...header().querySelectorAll(".sidebadge")].map((b) => b.textContent);
    expect(badges).toEqual(["只读"]);
  });

  it("puts the new conversation beside the title, not in the input row", () => {
    draw();
    const newChat = screen.getByRole("button", { name: "新会话" });
    expect(header().contains(newChat)).toBe(true);
    expect(footer().contains(newChat)).toBe(false);
  });

  it("tells what the panel is for before anything is asked of it", () => {
    draw();
    expect(screen.getByText(/不会影响主会话/)).toBeTruthy();
    expect(screen.getByText(/自动释放/)).toBeTruthy();
  });
});

describe("the side panel's input row", () => {
  it("keeps the quotes above the box, where they stay put", async () => {
    draw();
    select("第 3 行的 panic 是怎么来的");
    await userEvent.click(screen.getByRole("button", { name: "引用选中内容" }));
    const quotes = document.querySelector(".sidequotes") as HTMLElement;
    expect(quotes).toBeTruthy();
    // The quotes belong to the input row, so they do not scroll away with the
    // conversation above them.
    expect(footer().contains(quotes)).toBe(true);
    const box = screen.getByRole("textbox", { name: "向辅助会话提问" });
    const order = Array.from(footer().children).indexOf(quotes) < Array.from(footer().children).indexOf(box.closest(".sideinput")!);
    expect(order).toBe(true);
  });

  it("carries the whole quote for a hover to show", async () => {
    draw();
    select("第 3 行的 panic 是怎么来的");
    await userEvent.click(screen.getByRole("button", { name: "引用选中内容" }));
    const shown = document.querySelector(".sidequotes span") as HTMLElement;
    expect(shown.getAttribute("title")).toBe("第 3 行的 panic 是怎么来的");
  });

  it("sends with an arrow in the corner of the box", () => {
    draw();
    const send = screen.getByRole("button", { name: "发送" });
    expect(send.querySelector(".studio-icon")).toBeTruthy();
    // The button sits in the box's own corner, so the two read as one control.
    expect(send.closest(".sideinput")).toBeTruthy();
    expect(send.textContent).toBe("");
  });
});
