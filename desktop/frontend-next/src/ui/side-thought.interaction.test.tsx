// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { SidePanel } from "./SidePanel";
import { useSideSession } from "./sidesession";
import { MockPort } from "../port/mock";
import type { AgentPort } from "../port/port";
import type { SideProgress } from "../port/side";

afterEach(() => {
  cleanup();
});

function deferred<T = string>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ok) => {
    resolve = ok;
  });
  return { promise, resolve };
}

function Drawer({ port }: { port: AgentPort }) {
  const session = useSideSession(port);
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>打开辅助会话</button>
      {open ? <SidePanel session={session} scope="test" onClose={() => setOpen(false)} /> : null}
    </>
  );
}

// A side conversation that is still being answered: the panel is handed the
// frames the kernel streams, one at a time.
function draw() {
  const port = new MockPort() as unknown as AgentPort;
  const pending = deferred();
  let progress!: (event: SideProgress) => void;
  vi.spyOn(port, "askSide").mockImplementation((_id, _question, _quotes, notify) => {
    progress = notify!;
    return pending.promise;
  });
  render(<Drawer port={port} />);
  return { pending, progress: (value: SideProgress) => act(() => progress(value)) };
}

const thought = () => document.querySelector(".think .tk-in");

describe("the thought behind a side answer", () => {
  it("shows what the model is thinking while the answer is being written", async () => {
    const { progress } = draw();
    await userEvent.type(await screen.findByRole("textbox", { name: "向辅助会话提问" }), "这个函数做什么？");
    await userEvent.click(screen.getByRole("button", { name: "发送" }));
    progress({ kind: "thinking", reasoning: "先看这个函数读了什么" });
    await waitFor(() => expect(thought()?.textContent).toContain("先看这个函数读了什么"));
  });

  it("keeps every thought the model had, in the order it had them", async () => {
    const { progress } = draw();
    await userEvent.type(await screen.findByRole("textbox", { name: "向辅助会话提问" }), "问题");
    await userEvent.click(screen.getByRole("button", { name: "发送" }));
    progress({ kind: "thinking", reasoning: "先看日志" });
    progress({ kind: "thinking", reasoning: "再看配置" });
    await waitFor(() => expect(thought()?.textContent).toBe("先看日志再看配置"));
  });

  it("keeps the thought in the record once the answer is in", async () => {
    const { pending, progress } = draw();
    await userEvent.type(await screen.findByRole("textbox", { name: "向辅助会话提问" }), "问题");
    await userEvent.click(screen.getByRole("button", { name: "发送" }));
    progress({ kind: "thinking", reasoning: "先看日志" });
    await waitFor(() => expect(thought()?.textContent).toContain("先看日志"));
    pending.resolve("这是答案");
    await screen.findByText("这是答案");
    const folded = document.querySelector('.sideturn[data-role="side"] details.think') as HTMLDetailsElement;
    expect(folded).toBeTruthy();
    expect(folded.open).toBe(false);
    expect(folded.querySelector(".tk-in")?.textContent).toContain("先看日志");
    // Folded is not gone: the reader can open the thought again.
    await userEvent.click(folded.querySelector("summary") as HTMLElement);
    await waitFor(() => expect((document.querySelector("details.think") as HTMLDetailsElement).open).toBe(true));
  });

  it("draws no thought when the model did not think aloud", async () => {
    const { pending, progress } = draw();
    await userEvent.type(await screen.findByRole("textbox", { name: "向辅助会话提问" }), "问题");
    await userEvent.click(screen.getByRole("button", { name: "发送" }));
    progress({ kind: "thinking" });
    progress({ kind: "text", text: "这是答案" });
    expect(document.querySelector("details.think")).toBeNull();
    pending.resolve("这是答案");
    await screen.findByText("这是答案");
    expect(document.querySelector("details.think")).toBeNull();
  });
});
