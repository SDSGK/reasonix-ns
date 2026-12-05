// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { SidePanel } from "./SidePanel";
import { useSideSession } from "./sidesession";
import { MockPort } from "../port/mock";
import type { AgentPort } from "../port/port";
import type { SideProgress } from "../port/side";

afterEach(cleanup);

function Drawer({ port }: { port: AgentPort }) {
  const session = useSideSession(port);
  return <SidePanel session={session} scope="test" onClose={() => {}} />;
}

function draw(extra: Partial<AgentPort> = {}) {
  const port = Object.assign(new MockPort(), extra) as unknown as AgentPort;
  const view = render(<Drawer port={port} />);
  return { port, view };
}

describe("stopping an answer that is still being written", () => {
  it("stops the answer, and keeps what was said before the stop", async () => {
    const { port } = draw();
    let notify!: (event: SideProgress) => void;
    // The kernel writes until the request goes away: a stop is that request
    // being withdrawn, so the mock honours the signal it is handed.
    vi.spyOn(port, "askSide").mockImplementation((_id, _question, _quotes, onProgress, signal) => {
      notify = onProgress!;
      return new Promise<string>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    });
    await userEvent.type(screen.getByRole("textbox", { name: "向辅助会话提问" }), "讲讲这个仓库");
    await userEvent.click(screen.getByRole("button", { name: "发送" }));

    // While it is being written, the answer can be stopped.
    const stop = await screen.findByRole("button", { name: "停止" });
    expect(stop).toBeTruthy();
    // The send button is still there: it says what happens next, it just
    // cannot be pressed.
    expect((screen.getByRole("button", { name: "发送" }) as HTMLButtonElement).disabled).toBe(true);

    act(() => notify({ kind: "text", text: "已经写下的部分" }));
    await screen.findByText("已经写下的部分");
    await userEvent.click(stop);

    // What was written before the stop is kept: the reader stopped it, they
    // did not lose it.
    await waitFor(() => expect(screen.getAllByText("已经写下的部分").length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.queryByRole("button", { name: "停止" })).toBeNull());
    // The question is not handed back to be asked again.
    expect((screen.getByRole("textbox", { name: "向辅助会话提问" }) as HTMLTextAreaElement).value).toBe("");
    expect(screen.getByText("讲讲这个仓库")).toBeTruthy();
  });

  it("offers no stop while nothing is being written", () => {
    draw();
    expect(screen.queryByRole("button", { name: "停止" })).toBeNull();
    expect(screen.getByRole("button", { name: "发送" })).toBeTruthy();
  });
});
