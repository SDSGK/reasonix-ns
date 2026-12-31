// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { boot, STORAGE } from "../i18n";
import { MockPort } from "../port/mock";
import { WorkbenchPanel } from "./WorkbenchPanel";
import { keyOf, labelOf, type Surface } from "./workbench_tabs";

beforeEach(() => { localStorage.setItem(STORAGE, "zh"); boot(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

const ROOT = "/projects/demo";

function draw(root = ROOT) {
  const container = render(<WorkbenchPanel port={new MockPort()} tabs={[]} manual shown scheme="light" changes={[]}
    workspaceRoot={root}
    onCloseManual={vi.fn()} onSurfaces={vi.fn()} onExternal={vi.fn()} />).container;
  return container;
}

describe("pasted files as a workbench surface", () => {
  it("gives the surface a key scoped to its project root", () => {
    const surface: Surface = { kind: "attachments", root: ROOT };
    expect(keyOf(surface)).toBe(`attachments:${ROOT}`);
    expect(keyOf({ kind: "attachments", root: "/projects/other" })).toBe("attachments:/projects/other");
    expect(labelOf(surface, {})).toContain("粘贴文件管理");
  });

  it("offers a launcher entry after quick commands", () => {
    const c = draw();
    const cmds = c.querySelector('[data-action="workbench.launch-quick-commands"]');
    const files = c.querySelector('[data-action="workbench.launch-attachments"]');
    expect(cmds).not.toBeNull();
    expect(files).not.toBeNull();
    expect(cmds!.compareDocumentPosition(files!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("opens the attachment library as its own tab and shows the empty state", async () => {
    const c = draw();
    expect(c.querySelector('[data-surface="attachments-library"]')).toBeNull();
    fireEvent.click(c.querySelector<HTMLElement>('[data-action="workbench.launch-attachments"]')!);
    await waitFor(() => expect(c.querySelector('[data-surface="attachments-library"]')).not.toBeNull());
    expect(document.querySelector(`[data-key="attachments:${ROOT}"]`)).not.toBeNull();
    await waitFor(() => expect(c.querySelector('[role="status"]')?.textContent).toContain("还没有粘贴的文件"));
  });
});
