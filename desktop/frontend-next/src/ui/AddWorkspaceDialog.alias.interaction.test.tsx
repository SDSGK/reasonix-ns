// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddWorkspaceDialog } from "./AddWorkspaceDialog";

afterEach(cleanup);

function renderDialog(overrides: Partial<Parameters<typeof AddWorkspaceDialog>[0]> = {}) {
  const props = {
    busy: false,
    sources: ["/srv/main"],
    icon: "folder" as const,
    color: "default" as const,
    name: "main",
    nameDraft: "",
    onName: vi.fn(),
    onPickFolder: vi.fn(),
    onAddSource: vi.fn(),
    onRemoveSource: vi.fn(),
    onIcon: vi.fn(),
    onColor: vi.fn(),
    onSubmit: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<AddWorkspaceDialog {...props} />);
  return props;
}

describe("the add-workspace dialog", () => {
  it("offers an editable display name, defaulting to the folder name", () => {
    const props = renderDialog();
    const input = screen.getByLabelText("显示名称（留空则用文件夹名）") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("main");
    fireEvent.change(input, { target: { value: "主项目" } });
    expect(props.onName).toHaveBeenCalledWith("主项目");
  });

  it("keeps the choose-folder button as a one-line labelled control", () => {
    renderDialog();
    const btn = document.querySelector(".addws .pickup") as HTMLElement;
    expect(btn).toBeTruthy();
    expect(btn.textContent).toContain("选择文件夹");
    // The button is no longer the 30px icon-only square from app.css.
    expect(btn.classList.contains("pickup")).toBe(true);
  });

  it("keeps the whole form when the kernel has no native picker", () => {
    renderDialog({ canPickFolder: false });
    // The browser cannot open a native dialog, so the button becomes a hint —
    // but the name field, mark controls and path field all remain.
    expect(document.querySelector(".addws .pickup")).toBeNull();
    expect(document.querySelector(".addws-typed-hint")?.textContent).toContain("无法打开文件夹选择器");
    expect(screen.getByLabelText("显示名称（留空则用文件夹名）")).toBeTruthy();
    expect(screen.getByLabelText("工作区路径")).toBeTruthy();
  });
});
