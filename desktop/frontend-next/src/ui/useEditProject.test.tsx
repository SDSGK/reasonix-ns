// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { HubPort, TreeWorkspace } from "../port/hub";
import { useEditProject } from "./useEditProject";

const ws = (root: string, extraRoots: string[] = []): TreeWorkspace =>
  ({ root, name: root.split("/").at(-1) || root, extraRoots, remembered: true, sessions: [] }) as TreeWorkspace;

type EditApi = ReturnType<typeof useEditProject>;

// One component owns the hook and its dialog, so a state change inside the
// hook re-renders the portals the same way Workspaces.tsx does.
function harness() {
  let api: EditApi | null = null;
  const Component = ({ hub, reload, onError }: { hub: HubPort; reload: () => Promise<void>; onError: (e: unknown) => void }) => {
    api = useEditProject(hub, reload, onError);
    return <>{api.dialog}</>;
  };
  return {
    Component,
    get: () => {
      if (!api) throw new Error("harness not rendered");
      return api;
    },
  };
}

// The edit dialog is the first child of the hook's fragment; the remaining
// children are the swap chooser and its confirmation.
function editDialogProps(dialog: ReactNode) {
  const children = (dialog as { props: { children: unknown[] } }).props.children;
  return (children[0] as { props: { onAddSource: (p: string) => void; onSubmit: () => void; onClose: () => void } }).props;
}

afterEach(() => cleanup());

describe("editing project folders", () => {
  it("saves granted extra folders even with no open pane", async () => {
    const editProjectExtraRoots = vi.fn().mockResolvedValue({ extraRoots: ["/work/backend"] });
    const hub = {
      hostCapabilities: vi.fn().mockResolvedValue({ pickFolder: true, addWorkspace: true }),
      editProjectExtraRoots,
      runtimes: vi.fn().mockResolvedValue([]),
    } as unknown as HubPort;
    const reload = vi.fn().mockResolvedValue(undefined);
    const onError = vi.fn();
    const h = harness();
    render(<h.Component hub={hub} reload={reload} onError={onError} />);

    await act(async () => { await h.get().openFor(ws("/work/front")); });
    expect(h.get().dialog).not.toBeNull();
    await act(async () => { editDialogProps(h.get().dialog).onAddSource("/work/backend"); });
    await act(async () => { editDialogProps(h.get().dialog).onSubmit(); });

    expect(editProjectExtraRoots).toHaveBeenCalledWith("/work/front", ["/work/backend"], []);
    expect(onError).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalled();
  });

  it("reports a refused folder instead of silently doing nothing", async () => {
    const editProjectExtraRoots = vi.fn().mockRejectedValue(new Error("folder refused"));
    const hub = {
      hostCapabilities: vi.fn().mockResolvedValue({ pickFolder: true, addWorkspace: true }),
      editProjectExtraRoots,
    } as unknown as HubPort;
    const onError = vi.fn();
    const h = harness();
    render(<h.Component hub={hub} reload={vi.fn().mockResolvedValue(undefined)} onError={onError} />);
    await act(async () => { await h.get().openFor(ws("/work/front")); });
    await act(async () => { editDialogProps(h.get().dialog).onAddSource("/work/backend"); });
    await act(async () => { editDialogProps(h.get().dialog).onSubmit(); });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "folder refused" }));
  });

  it("confirms before promoting an extra folder to primary", async () => {
    const swapPrimaryRoot = vi.fn().mockResolvedValue({ root: "/work/backend", extraRoots: ["/work/front"] });
    const hub = {
      hostCapabilities: vi.fn().mockResolvedValue({ pickFolder: true, addWorkspace: true }),
      swapPrimaryRoot,
    } as unknown as HubPort;
    const reload = vi.fn().mockResolvedValue(undefined);
    const onError = vi.fn();
    const h = harness();
    render(<h.Component hub={hub} reload={reload} onError={onError} />);
    await act(async () => { await h.get().openFor(ws("/work/front", ["/work/backend", "/work/docs"])); });

    const pick = screen.getByRole("button", { name: /设为主目录：\/work\/backend/ });
    fireEvent.click(pick);
    const confirm = screen.getByRole("alertdialog", { name: "设为主目录" });
    expect(confirm.textContent).toContain("工作区根");
    expect(confirm.textContent).toContain("会话路径归属");
    fireEvent.click(within(confirm).getByRole("button", { name: "取消" }));
    expect(swapPrimaryRoot).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /设为主目录：\/work\/backend/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "确认切换" }));
    });
    expect(swapPrimaryRoot).toHaveBeenCalledWith("/work/front", "/work/backend");
    expect(reload).toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(h.get().dialog).toBeNull();
  });

  it("reports a refused swap and keeps the edit form open", async () => {
    const swapPrimaryRoot = vi.fn().mockRejectedValue(new Error("folder vetted out"));
    const hub = {
      hostCapabilities: vi.fn().mockResolvedValue({ pickFolder: true, addWorkspace: true }),
      swapPrimaryRoot,
    } as unknown as HubPort;
    const reload = vi.fn().mockResolvedValue(undefined);
    const onError = vi.fn();
    const h = harness();
    render(<h.Component hub={hub} reload={reload} onError={onError} />);
    await act(async () => { await h.get().openFor(ws("/work/front", ["/work/backend"])); });

    fireEvent.click(screen.getByRole("button", { name: /设为主目录：\/work\/backend/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "确认切换" }));
    });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "folder vetted out" }));
    expect(reload).not.toHaveBeenCalled();
    expect(h.get().dialog).not.toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("offers only saved extras for promotion", async () => {
    const hub = {
      hostCapabilities: vi.fn().mockResolvedValue({ pickFolder: true, addWorkspace: true }),
      swapPrimaryRoot: vi.fn(),
    } as unknown as HubPort;
    const h = harness();
    render(<h.Component hub={hub} reload={vi.fn()} onError={vi.fn()} />);
    await act(async () => { await h.get().openFor(ws("/work/front")); });
    await act(async () => { editDialogProps(h.get().dialog).onAddSource("/work/unsaved"); });
    expect(screen.queryByRole("button", { name: /设为主目录/ })).toBeNull();
  });
});
