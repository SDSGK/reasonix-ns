// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import "./testkit";
import { Chrome } from "./Chrome";
import { Pane } from "./Pane";
import { MockPort } from "../port/mock";
import type { RuntimeView } from "../port/hub";
import type { AgentPort } from "../port/port";
import { setSidePanelOpen } from "./sideOpen";

afterEach(() => {
  cleanup();
  setSidePanelOpen("p1", false);
  document.getSelection()?.removeAllRanges();
  vi.restoreAllMocks();
});

// The pane holds the conversation, so it is the pane that answers "where does
// this passage go": the side conversation of this pane, and its panel.
function mount(port: MockPort, id = "p1") {
  return render(<>
    <Chrome
      port={port as unknown as AgentPort}
      status={null}
      workspace={null}
      title="w"
      steer={0}
      account={null}
      theme="light"
      onTheme={() => {}}
      onFind={() => {}}
      view="flow"
      rows={0}
      surfaces={0}
      onView={() => {}}
      scope={id}
    />
    <Pane port={port as unknown as AgentPort} rt={{ id, root: "/w", name: "w" } as RuntimeView}
      title="w" active visible sideHost={null} side={false} onFocus={() => {}} onReport={() => {}}
      onSessionChanged={() => {}} pulse={0} findPulse={0} onSettings={() => {}} needsProject={false}
      onOpenProject={() => {}} onKeepHere={() => {}} theme="dark" dockW={560} dockMax={880} onDockW={() => {}} />
  </>);
}

function withAnswer(port: MockPort) {
  vi.spyOn(port, "history").mockResolvedValue([
    { role: "user", content: "这是什么？", msgIndex: 1 },
    { role: "assistant", content: "第一段说明。\n\n第二段说明。", msgIndex: 2 },
  ]);
  return port;
}

async function selectInAnswer(text: string) {
  const paragraph = await waitFor(() => {
    const el = [...document.querySelectorAll<HTMLElement>(".call .txt p")]
      .find((p) => p.textContent?.includes(text));
    if (!el) throw new Error("answer not rendered");
    return el;
  });
  const answer = paragraph.closest<HTMLElement>(".call .txt")!;
  const node = paragraph.firstChild!;
  const range = document.createRange();
  const at = node.textContent!.indexOf(text);
  range.setStart(node, at);
  range.setEnd(node, at + text.length);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent.mouseUp(answer);
  return answer;
}

it("hands the selected passage to this pane's side question and opens its panel", async () => {
  const port = withAnswer(new MockPort());
  mount(port);
  await selectInAnswer("第二段");
  await userEvent.click(await screen.findByRole("button", { name: "引用到辅助会话" }));
  // The panel comes open on its own: the question is asked of that passage,
  // and the passage is waiting for the question.
  const panel = await screen.findByRole("complementary", { name: "辅助会话" });
  await waitFor(() => expect(panel.textContent).toContain("第二段"));
});

it("keeps the passage out of the main conversation", async () => {
  const port = withAnswer(new MockPort());
  mount(port);
  await selectInAnswer("第二段");
  await userEvent.click(await screen.findByRole("button", { name: "引用到辅助会话" }));
  await screen.findByRole("complementary", { name: "辅助会话" });
  // The main input is untouched: a side question never writes into the
  // conversation it was asked beside.
  const box = screen.getByRole("combobox", { name: "任务输入" }) as HTMLTextAreaElement;
  expect(box.value).toBe("");
  // The passage waits in the side conversation, under its own quote list.
  const quoted = document.querySelector(".sidequotes span") as HTMLElement;
  expect(quoted.textContent).toBe("第二段");
});
