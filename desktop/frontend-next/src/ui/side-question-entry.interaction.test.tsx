// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "./testkit";
import { Chrome } from "./Chrome";
import { Pane } from "./Pane";
import { MockPort } from "../port/mock";
import type { RuntimeView } from "../port/hub";
import { setSidePanelOpen } from "./sideOpen";

afterEach(() => {
  cleanup();
  setSidePanelOpen("p1", false);
  vi.restoreAllMocks();
});

// The switch that opens the side conversation stands in the window's title bar,
// above the pane: the window says which pane's panel stands open, and the pane
// draws it. So the two are mounted together here, sharing one scope — which is
// how the window and the pane address the same conversation in the app.
function mount(port = new MockPort(), id = "p1") {
  return render(<>
    <Chrome
      port={port}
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
    <Pane port={port} rt={{ id, root: "/w", name: "w" } as RuntimeView}
      title="w" active visible sideHost={null} side={false} onFocus={() => {}} onReport={() => {}}
      onSessionChanged={() => {}} pulse={0} findPulse={0} onSettings={() => {}} needsProject={false}
      onOpenProject={() => {}} onKeepHere={() => {}} theme="dark" dockW={560} dockMax={880} onDockW={() => {}} />
  </>);
}

const entry = (root: ParentNode) => root.querySelector<HTMLButtonElement>('[data-action="side.toggle"]');

it("the side question is an icon in the window's title bar, not in the composer's row", async () => {
  const view = mount();
  await waitFor(() => expect(entry(view.container)).not.toBeNull());
  const button = entry(view.container)!;
  // It asks the model something, and the window is what holds the switch that
  // says which pane's panel stands open.
  expect(button.closest(".turntools")).toBeNull();
  expect(button.getAttribute("aria-label")).toBe("辅助会话");
  expect(button.textContent).not.toContain("辅助会话 ");
});

it("opens and closes the side panel, and says which state it is in", async () => {
  const view = mount();
  await waitFor(() => expect(entry(view.container)).not.toBeNull());
  const button = entry(view.container)!;
  expect(button.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(button);
  expect(await screen.findByRole("textbox", { name: "向辅助会话提问" })).not.toBeNull();
  expect(button.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(button);
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "向辅助会话提问" })).toBeNull());
  expect(button.getAttribute("aria-pressed")).toBe("false");
});

it("stays available while a turn is running", async () => {
  const port = new MockPort();
  const st = await port.status();
  vi.spyOn(port, "status").mockResolvedValue({ ...st, running: true });
  const view = mount(port);
  await waitFor(() => expect(entry(view.container)).not.toBeNull());
  await new Promise((r) => setTimeout(r, 50));
  expect(entry(view.container)!.disabled).toBe(false);
});
