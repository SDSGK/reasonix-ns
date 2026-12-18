// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "./testkit";
import { boot, STORAGE } from "../i18n";
import { MockPort } from "../port/mock";
import type { WorkspaceChange } from "../port/port";
import { WorkbenchPanel } from "./WorkbenchPanel";
import { FileOpPromptHost, resetNameAsk } from "./FileOpPrompt";

beforeEach(() => { localStorage.setItem(STORAGE, "zh"); boot(); });
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); resetNameAsk(); });

const changes: WorkspaceChange[] = [{ path: "a.ts", status: "M" }, { path: "b.ts", status: "M" }];

function draw() {
  const port = new MockPort();
  const user = userEvent.setup();
  const view = render(<WorkbenchPanel port={port} tabs={[]} manual shown scheme="light" changes={changes}
    onCloseManual={vi.fn()} onSurfaces={vi.fn()} onExternal={vi.fn()} />);
  return { ...view, user, port };
}

const tab = (name: string) => document.querySelector<HTMLButtonElement>(`[data-explorer-view="${name}"]`)!;

it("switches the explorer between files, changes and commit history", async () => {
  const { user, container } = draw();
  await user.click(container.querySelector<HTMLElement>('[data-action="workbench.files"]')!);
  await waitFor(() => expect(container.querySelector(".workbench-filelist")).toBeTruthy());
  expect(tab("changes").textContent).toContain("2 个文件");
  expect(container.querySelector(".workbench-changes")).toBeNull();
  expect(container.querySelector(".workbench-history")).toBeNull();

  await user.click(tab("changes"));
  expect(tab("changes").getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector(".workbench-changes")).toBeTruthy();
  expect(container.querySelector(".workbench-filelist")).toBeNull();
  expect(container.querySelector(".workbench-history")).toBeNull();

  await user.click(tab("history"));
  expect(tab("history").getAttribute("aria-pressed")).toBe("true");
  await waitFor(() => expect(container.querySelector("details.workbench-history")).toBeTruthy());
  expect(container.querySelector(".workbench-changes")).toBeNull();
  expect(container.querySelector(".workbench-filelist")).toBeNull();

  await user.click(tab("files"));
  expect(container.querySelector(".workbench-filelist")).toBeTruthy();
  expect(container.querySelector(".workbench-history")).toBeNull();

  // The quick-command list is its own explorer view, distinct from the tree.
  await user.click(tab("commands"));
  expect(tab("commands").getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector(".quick-commands")).toBeTruthy();
  expect(container.querySelector(".workbench-filelist")).toBeNull();
});

it("creates a file at the workspace root from the file tree title bar", async () => {
  const port = new MockPort();
  const op = vi.spyOn(port, "workspaceOp").mockResolvedValue({ action: "touch", path: "root.txt", to: "" });
  render(<><WorkbenchPanel port={port} tabs={[]} manual shown scheme="light" changes={[]}
    onCloseManual={vi.fn()} onSurfaces={vi.fn()} onExternal={vi.fn()} /><FileOpPromptHost /></>);
  const btn = document.querySelector<HTMLButtonElement>(".workbench-files-head .workbench-files-new")!;
  expect(btn).toBeTruthy();
  expect(btn.getAttribute("aria-label")).toContain("新建文件");
  await userEvent.click(btn);
  const input = await waitFor(() => document.querySelector<HTMLInputElement>(".fileop-prompt-input")!);
  await userEvent.type(input, "root.txt{enter}");
  await waitFor(() => expect(op).toHaveBeenCalledWith(
    expect.objectContaining({ action: "touch", path: "", name: "root.txt" }), expect.anything(),
  ));
});
