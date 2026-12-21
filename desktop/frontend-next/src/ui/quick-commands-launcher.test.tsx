// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { boot, STORAGE } from "../i18n";
import { MockPort } from "../port/mock";
import { WorkbenchPanel } from "./WorkbenchPanel";
import { keyOf, labelOf, type Surface } from "./workbench_tabs";

beforeEach(() => { localStorage.setItem(STORAGE, "zh"); boot(); localStorage.clear(); });
afterEach(() => { cleanup(); localStorage.clear(); });

const ROOT = "/projects/demo";

function draw(root = ROOT) {
  const container = render(<WorkbenchPanel port={new MockPort()} tabs={[]} manual shown scheme="light" changes={[]}
    workspaceRoot={root}
    onCloseManual={vi.fn()} onSurfaces={vi.fn()} onExternal={vi.fn()} />).container;
  return container;
}

describe("quick commands as the launcher's fifth surface", () => {
  it("gives the surface a key scoped to its project root", () => {
    const surface: Surface = { kind: "quickCommands", root: ROOT };
    expect(keyOf(surface)).toBe(`quickCommands:${ROOT}`);
    expect(keyOf({ kind: "quickCommands", root: "/projects/other" })).toBe("quickCommands:/projects/other");
    expect(labelOf(surface, {})).toContain("快捷指令");
  });

  it("offers a launcher entry right after the project wiki", () => {
    const c = draw();
    const wiki = c.querySelector('[data-action="workbench.launch-wiki"]');
    const cmds = c.querySelector('[data-action="workbench.launch-quick-commands"]');
    expect(wiki).not.toBeNull();
    expect(cmds).not.toBeNull();
    // The quick-commands button follows the wiki button in DOM order.
    expect(wiki!.compareDocumentPosition(cmds!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("opens a dedicated management surface on click, not an explorer sub-view", () => {
    const c = draw();
    expect(c.querySelector('[data-surface="quick-commands-view"]')).toBeNull();
    fireEvent.click(c.querySelector<HTMLElement>('[data-action="workbench.launch-quick-commands"]')!);
    // A tab for the new surface exists, and the management page is drawn.
    expect(c.querySelector('[data-surface="quick-commands-view"]')).not.toBeNull();
    const tab = c.querySelector<HTMLElement>(`[data-key="quickCommands:${ROOT}"]`);
    expect(tab).not.toBeNull();
    // No commands tab remains under the explorer's file tree.
    expect(c.querySelector('[data-explorer-view="commands"]')).toBeNull();
  });

  it("offers add / start controls on the management page", () => {
    const c = draw();
    fireEvent.click(c.querySelector<HTMLElement>('[data-action="workbench.launch-quick-commands"]')!);
    const page = c.querySelector('[data-surface="quick-commands-view"]')!;
    expect(page.querySelector('[data-action="workbench.quick-command.add"]')).not.toBeNull();
  });
});
