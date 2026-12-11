// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "./testkit";
import { boot, STORAGE } from "../i18n";
import { MockPort } from "../port/mock";
import type { WorkspaceChange } from "../port/port";
import { WorkbenchPanel } from "./WorkbenchPanel";

beforeEach(() => { localStorage.setItem(STORAGE, "zh"); boot(); });
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

const changes: WorkspaceChange[] = [
  { path: "a.ts", status: "M" },
  { path: "b.ts", status: "M" },
];

function draw() {
  const port = new MockPort();
  vi.spyOn(port, "changeDiff").mockImplementation(async (path) => ({
    path,
    diff: `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old ${path}\n+new ${path}\n`,
    truncated: false,
  }));
  const onToggle = vi.fn();
  const props = {
    port, tabs: [], manual: true, shown: true, scheme: "light" as const, changes,
    revealChanges: 0, fullMode: { full: false, onToggle },
    onCloseManual: vi.fn(), onSurfaces: vi.fn(), onExternal: vi.fn(),
  };
  const view = render(<WorkbenchPanel {...props} />);
  return { ...view, port, props, onToggle, user: userEvent.setup() };
}

it("keeps the changes tab permanent and reuses one full-screen diff window", async () => {
  const { container, props, rerender, onToggle, user } = draw();
  const changesTab = () => container.querySelector<HTMLElement>('[data-key="changes:"]')!;
  rerender(<WorkbenchPanel {...props} revealChanges={1} />);
  await waitFor(() => expect(container.querySelectorAll(".wb-diff")).toHaveLength(2));
  expect(changesTab()).toBeTruthy();
  expect(changesTab().querySelector(".workbench-tab-close")).toBeNull();

  await user.click(container.querySelector<HTMLElement>('.wb-change .wb-diff-n')!);
  await waitFor(() => expect(screen.getByRole("tab", { name: "a.ts" })).toBeTruthy());
  expect(onToggle).toHaveBeenCalled();
  expect(container.querySelector(".workbench-diff .wb-diff")).toBeTruthy();
  expect(screen.getAllByRole("tab")).toHaveLength(2);

  await user.click(changesTab().querySelector<HTMLElement>(".workbench-tab-pick")!);
  await waitFor(() => expect(container.querySelectorAll(".wb-diff")).toHaveLength(2));
  await user.click(container.querySelector<HTMLElement>('[data-target="b.ts"].wb-diff-n')!);
  await waitFor(() => expect(screen.getByRole("tab", { name: "b.ts" })).toBeTruthy());
  expect(screen.queryByRole("tab", { name: "a.ts" })).toBeNull();
  expect(screen.getAllByRole("tab")).toHaveLength(2);
});
