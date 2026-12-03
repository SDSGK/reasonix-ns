// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  vi.restoreAllMocks();
});

// The switch that opens the side conversation is in the window's title bar; the
// panel it opens is drawn by the pane that owns the conversation. Both are here
// so the two can be read against each other.
function mount(id = "p1") {
  const port = new MockPort() as unknown as AgentPort;
  return render(
    <>
      <Chrome
        port={port}
        workspace={null}
        status={{ workspaceRoot: "/tmp/proj", sessionPath: "/tmp/proj/s.jsonl" } as never}
        title="给 export 补测试"
        steer={0}
        account={null}
        theme="light"
        onTheme={() => {}}
        onFind={() => {}}
        view="flow" rows={0} surfaces={0} onView={() => {}}
        onError={() => {}}
        scope={id}
      />
      <Pane
        port={port}
        rt={{ id, root: "/w", name: "w" } as RuntimeView}
        title="w" active visible sideHost={null} side={false}
        onFocus={() => {}} onReport={() => {}} onSessionChanged={() => {}}
        pulse={0} findPulse={0} onSettings={() => {}} needsProject={false}
        onOpenProject={() => {}} onKeepHere={() => {}} theme="dark"
        dockW={560} dockMax={880} onDockW={() => {}}
      />
    </>,
  );
}

const entry = () => screen.getByRole("button", { name: "辅助会话" });
const panel = () => screen.queryByRole("complementary", { name: "辅助会话" });

it("opens the side conversation of the pane the switch belongs to", async () => {
  mount();
  expect(panel()).toBeNull();
  fireEvent.click(entry());
  await waitFor(() => expect(panel()).not.toBeNull());
  // The panel floats over its own conversation, not over another pane's.
  expect(panel()!.closest(".pane")).toBeTruthy();
});

it("closes on Escape and hands focus back to the switch that opened it", async () => {
  mount();
  fireEvent.click(entry());
  const box = await screen.findByRole("textbox", { name: "向辅助会话提问" });
  box.focus();
  fireEvent.keyDown(box, { key: "Escape" });
  await waitFor(() => expect(panel()).toBeNull());
  expect(document.activeElement).toBe(entry());
  expect(entry().getAttribute("aria-pressed")).toBe("false");
});

it("returns focus to the switch when the close cross is used, too", async () => {
  mount();
  fireEvent.click(entry());
  fireEvent.click(await screen.findByRole("button", { name: "关闭辅助会话" }));
  await waitFor(() => expect(panel()).toBeNull());
  expect(document.activeElement).toBe(entry());
});

it("keeps one panel per pane, and a fresh one on reopening", async () => {
  mount();
  fireEvent.click(entry());
  await waitFor(() => expect(panel()).not.toBeNull());
  expect(screen.getAllByRole("complementary", { name: "辅助会话" })).toHaveLength(1);
  fireEvent.click(entry());
  await waitFor(() => expect(panel()).toBeNull());
  fireEvent.click(entry());
  expect(await screen.findByRole("textbox", { name: "向辅助会话提问" })).toBeTruthy();
});

it("closes the collapsed panel with Escape, restores focus and reopens expanded", async () => {
  mount();
  fireEvent.click(entry());
  fireEvent.click(await screen.findByRole("button", { name: "收起辅助会话" }));
  const expand = screen.getByRole("button", { name: "展开辅助会话" });
  expand.focus();
  expect(entry().getAttribute("aria-pressed")).toBe("true");
  fireEvent.keyDown(expand, { key: "Escape" });
  await waitFor(() => expect(panel()).toBeNull());
  expect(document.activeElement).toBe(entry());
  fireEvent.click(entry());
  expect(await screen.findByRole("textbox", { name: "向辅助会话提问" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "收起辅助会话" }).getAttribute("aria-expanded")).toBe("true");
});
