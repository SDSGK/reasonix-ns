// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MockPort } from "../port/mock";
import { WorkbenchPanel } from "./WorkbenchPanel";

afterEach(() => { cleanup(); localStorage.clear(); });

const mount = () =>
  render(<WorkbenchPanel port={new MockPort()} tabs={[]} manual={false} shown scheme="light" changes={[]} onCloseManual={vi.fn()} onSurfaces={vi.fn()} onExternal={vi.fn()} />);

describe("the workbench start menu once the explorer is chosen", () => {
  it("hands the whole workbench to the tree when nothing is open yet", () => {
    const { container } = mount();
    expect(container.querySelector(".workbench-launcher")).not.toBeNull();
    fireEvent.click(container.querySelector('[data-action="workbench.launch-files"]')!);
    const body = container.querySelector(".workbench-body")!;
    expect(body.hasAttribute("data-files")).toBe(true);
    // No file or change is open: the tree fills the workbench and the
    // "pick a file on the left" canvas is not shown at all.
    expect(body.hasAttribute("data-files-only")).toBe(true);
    expect(container.querySelector(".workbench-launcher")).toBeNull();
    expect(screen.queryByText("从左侧选一个文件")).toBeNull();
  });

  it("comes back when the explorer is hidden again", () => {
    const { container } = mount();
    fireEvent.click(container.querySelector('[data-action="workbench.launch-files"]')!);
    fireEvent.click(container.querySelector('[aria-pressed="true"]')!);
    expect(container.querySelector(".workbench-launcher")).not.toBeNull();
  });
});
