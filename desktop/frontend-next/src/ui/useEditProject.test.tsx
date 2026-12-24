// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { HubPort, TreeWorkspace } from "../port/hub";
import { useEditProject } from "./useEditProject";

const ws = (root: string, extraRoots: string[] = []): TreeWorkspace =>
  ({ root, name: root.split("/").at(-1) || root, extraRoots, remembered: true, sessions: [] }) as TreeWorkspace;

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
    const { result } = renderHook(() => useEditProject(hub, reload, onError));

    await act(async () => { await result.current.openFor(ws("/work/front")); });
    expect(result.current.dialog).not.toBeNull();
    // Simulate the dialog's add-source callback through the rendered dialog's props.
    const dialog = result.current.dialog as { props: { onAddSource: (p: string) => void; onSubmit: () => void } };
    await act(async () => { dialog.props.onAddSource("/work/backend"); });
    const updated = result.current.dialog as { props: { onSubmit: () => void } };
    await act(async () => { updated.props.onSubmit(); });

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
    const { result } = renderHook(() => useEditProject(hub, vi.fn().mockResolvedValue(undefined), onError));
    await act(async () => { await result.current.openFor(ws("/work/front")); });
    const dialog = result.current.dialog as { props: { onAddSource: (p: string) => void; onSubmit: () => void } };
    await act(async () => { dialog.props.onAddSource("/work/backend"); });
    const updated = result.current.dialog as { props: { onSubmit: () => void } };
    await act(async () => { updated.props.onSubmit(); });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "folder refused" }));
  });
});
