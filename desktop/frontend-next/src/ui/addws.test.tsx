// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useAddWorkspace } from "./addws";
import type { HubPort } from "../port/hub";
import { projectAliases, resetProjectAlias } from "./projectAlias";

type Capabilities = { pickFolder: boolean; addWorkspace: boolean };

function hub(
  pickFolder: () => Promise<string | null>,
  capabilities: () => Promise<Capabilities> = async () => ({ pickFolder: true, addWorkspace: true }),
  addWorkspace: (path: string) => Promise<unknown> = vi.fn(async () => ({})),
  extra: Partial<HubPort> = {},
) {
  return { pickFolder, hostCapabilities: capabilities, addWorkspace, ...extra } as unknown as HubPort;
}

describe("adding a workspace", () => {
  it("opens a form rather than going straight to the folder", async () => {
    const port = hub(async () => "D:\\work\\project");
    const { result } = renderHook(() => useAddWorkspace(port, vi.fn(), vi.fn()));

    expect(result.current.dialog).toBeNull();
    act(() => result.current.add());
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    // Nothing is created until the person says so.
    expect(port.addWorkspace).not.toHaveBeenCalled();
  });

  it("adds the folder the form was given", async () => {
    const port = hub(async () => "D:\\work\\project");
    const reload = vi.fn(async () => undefined);
    const fail = vi.fn();
    const { result } = renderHook(() => useAddWorkspace(port, reload, fail));

    act(() => result.current.add());
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    act(() => result.current.pickFolder());
    await waitFor(() => expect(result.current.sources).toEqual(["D:\\work\\project"]));
    act(() => result.current.create());

    await waitFor(() => expect(port.addWorkspace).toHaveBeenCalledWith("D:\\work\\project"));
    expect(reload).toHaveBeenCalledOnce();
    expect(fail).not.toHaveBeenCalled();
  });

  it("keeps the first folder as the workspace and the rest as extra sources", async () => {
    const port = hub(async () => "/srv/main");
    const { result } = renderHook(() => useAddWorkspace(port, vi.fn(), vi.fn()));

    act(() => result.current.add());
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    act(() => result.current.addSource("/srv/main"));
    act(() => result.current.addSource("/srv/extra"));
    expect(result.current.sources).toEqual(["/srv/main", "/srv/extra"]);
    act(() => result.current.removeSource("/srv/main"));
    expect(result.current.sources).toEqual(["/srv/extra"]);
  });

  it("re-picks a chosen folder in place instead of appending it", async () => {
    const picker = vi.fn(async () => "/srv/corrected");
    const port = hub(picker);
    const { result } = renderHook(() => useAddWorkspace(port, vi.fn(), vi.fn()));

    act(() => result.current.add());
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    act(() => result.current.addSource("/srv/main"));
    act(() => result.current.addSource("/srv/wrong"));
    expect(result.current.sources).toEqual(["/srv/main", "/srv/wrong"]);

    act(() => result.current.editSource(1));
    await waitFor(() => expect(result.current.sources).toEqual(["/srv/main", "/srv/corrected"]));
    expect(result.current.sources).toHaveLength(2);
  });

  it("swaps when re-picking a folder already chosen elsewhere", async () => {
    const picker = vi.fn(async () => "/srv/main");
    const port = hub(picker);
    const { result } = renderHook(() => useAddWorkspace(port, vi.fn(), vi.fn()));

    act(() => result.current.add());
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    act(() => result.current.addSource("/srv/main"));
    act(() => result.current.addSource("/srv/extra"));
    act(() => result.current.editSource(1));
    await waitFor(() => expect(result.current.sources).toEqual(["/srv/extra", "/srv/main"]));
  });

  it("creates the workspace from the first folder only", async () => {
    const port = hub(async () => "/srv/main");
    const { result } = renderHook(() => useAddWorkspace(port, vi.fn(), vi.fn()));

    act(() => result.current.add());
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    act(() => result.current.addSource("/srv/main"));
    act(() => result.current.addSource("/srv/extra"));
    act(() => result.current.create());

    await waitFor(() => expect(port.addWorkspace).toHaveBeenCalledWith("/srv/main"));
    expect(port.addWorkspace).toHaveBeenCalledOnce();
  });

  it("grants the extra sources on the project's own runtime", async () => {
    const granted: string[] = [];
    const port = hub(
      async () => "/srv/main",
      undefined,
      vi.fn(async () => ({ root: "/srv/main", name: "main" })),
      {
        runtimes: vi.fn(async () => [{ id: "rt", base: "/srv/main", root: "/srv/main", name: "main" }]),
        portFor: vi.fn(() => ({ addWorkspaceRoot: vi.fn(async (p: string) => { granted.push(p); return { primary: "/srv/main", extra: [] }; }) }) as unknown as ReturnType<HubPort["portFor"]>),
      },
    );
    const { result } = renderHook(() => useAddWorkspace(port, vi.fn(), vi.fn()));

    act(() => result.current.add());
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    act(() => result.current.addSource("/srv/main"));
    act(() => result.current.addSource("/srv/extra"));
    act(() => result.current.create());

    await waitFor(() => expect(granted).toEqual(["/srv/extra"]));
  });

  it("keeps the project when an extra source is refused", async () => {
    const port = hub(
      async () => "/srv/main",
      undefined,
      vi.fn(async () => ({ root: "/srv/main", name: "main" })),
      {
        runtimes: vi.fn(async () => [{ id: "rt", base: "/srv/main", root: "/srv/main", name: "main" }]),
        portFor: vi.fn(() => ({ addWorkspaceRoot: vi.fn(async () => { throw new Error("too_broad"); }) }) as unknown as ReturnType<HubPort["portFor"]>),
      },
    );
    const fail = vi.fn();
    const { result } = renderHook(() => useAddWorkspace(port, vi.fn(), fail));

    act(() => result.current.add());
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    act(() => result.current.addSource("/srv/main"));
    act(() => result.current.addSource("/srv/extra"));
    act(() => result.current.create());

    await waitFor(() => expect(port.addWorkspace).toHaveBeenCalled());
    expect(fail).not.toHaveBeenCalled();
  });

  it("wears the mark the form chose", async () => {
    const port = hub(async () => "/srv/main", undefined, vi.fn(async () => ({ root: "/srv/main", name: "main" })));
    const { result } = renderHook(() => useAddWorkspace(port, vi.fn(), vi.fn()));

    act(() => result.current.add());
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    act(() => result.current.setIcon("package"));
    act(() => result.current.setColor("blue"));
    expect(result.current.icon).toBe("package");
    expect(result.current.color).toBe("blue");
    act(() => result.current.addSource("/srv/main"));
    act(() => result.current.create());
    await waitFor(() => expect(port.addWorkspace).toHaveBeenCalled());
  });

  it("remembers a typed display name but not one equal to the folder name", async () => {
    const port = hub(async () => "/srv/main", undefined, vi.fn(async () => ({ root: "/srv/main", name: "main" })));
    const { result } = renderHook(() => useAddWorkspace(port, vi.fn(), vi.fn()));

    act(() => result.current.add());
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    act(() => { result.current.addSource("/srv/main"); result.current.setNameDraft("我的主项目"); });
    act(() => result.current.create());
    await waitFor(() => expect(projectAliases.read("/srv/main")).toBe("我的主项目"));
    resetProjectAlias("/srv/main");

    // A name the same as the folder's adds no redundant alias.
    act(() => result.current.add());
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    act(() => { result.current.addSource("/srv/main"); result.current.setNameDraft("main"); });
    act(() => result.current.create());
    await waitFor(() => expect(port.addWorkspace).toHaveBeenCalledTimes(2));
    expect(projectAliases.read("/srv/main")).toBeUndefined();
  });

  it("opens the full form when the server has no native picker, and creates by typed path", async () => {
    const port = hub(async () => null, async () => ({ pickFolder: false, addWorkspace: true }));
    const reload = vi.fn(async () => undefined);
    const fail = vi.fn();
    const { result } = renderHook(() => useAddWorkspace(port, reload, fail));

    act(() => result.current.add());

    // A missing picker no longer strips the form down to a bare path field:
    // the same name/icon/folders form opens and folders are typed in instead.
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    expect(result.current.canPickFolder).toBe(false);
    act(() => result.current.addSource("/srv/project"));
    act(() => result.current.create());

    await waitFor(() => expect(port.addWorkspace).toHaveBeenCalledWith("/srv/project"));
    expect(reload).toHaveBeenCalledOnce();
    expect(fail).not.toHaveBeenCalled();
  });

  it("still keeps the bare path shortcut for a dropped folder", async () => {
    const port = hub(async () => null, async () => ({ pickFolder: false, addWorkspace: true }));
    const reload = vi.fn(async () => undefined);
    const fail = vi.fn();
    const { result } = renderHook(() => useAddWorkspace(port, reload, fail));

    // Dropped folders go straight in without a form; this path is unrelated
    // to the picker capability and must keep working in a browser.
    act(() => result.current.addPath("/srv/dropped"));
    await waitFor(() => expect(port.addWorkspace).toHaveBeenCalledWith("/srv/dropped"));
    expect(reload).toHaveBeenCalledOnce();
    expect(fail).not.toHaveBeenCalled();
  });

  it("reports a path the kernel refuses without claiming the window is the problem", async () => {
    const refusal = new Error("no such directory");
    const port = hub(
      async () => null,
      async () => ({ pickFolder: false, addWorkspace: true }),
      vi.fn(async () => { throw refusal; }),
    );
    const fail = vi.fn();
    const { result } = renderHook(() => useAddWorkspace(port, vi.fn(), fail));

    act(() => result.current.add());
    await waitFor(() => expect(result.current.dialog).not.toBeNull());
    act(() => result.current.addSource("/srv/missing"));
    act(() => result.current.create());

    await waitFor(() => expect(fail).toHaveBeenCalledWith(refusal));
  });

  it("says when the kernel cannot add workspaces at all", async () => {
    const port = hub(async () => null, async () => ({ pickFolder: false, addWorkspace: false }));
    const fail = vi.fn();
    const { result } = renderHook(() => useAddWorkspace(port, vi.fn(), fail));

    act(() => result.current.add());

    await waitFor(() => expect(fail).toHaveBeenCalledOnce());
    expect(String(fail.mock.calls[0]?.[0])).toContain("不支持添加工作区");
  });

  describe("the folder that was just added", () => {
    const added = { root: "/srv/project", name: "project", remembered: true, sessions: [] };

    it("is handed to the owner once the tree has been re-read, whichever way it was chosen", async () => {
      const order: string[] = [];
      const picked = hub(async () => "/srv/project", undefined, vi.fn(async () => added));
      const onAdded = vi.fn(async () => { order.push("opened"); });
      const reload = vi.fn(async () => { order.push("reloaded"); });
      const { result } = renderHook(() => useAddWorkspace(picked, reload, vi.fn(), onAdded));

      act(() => result.current.add());
      await waitFor(() => expect(result.current.dialog).not.toBeNull());
      act(() => result.current.addSource("/srv/project"));
      act(() => result.current.create());
      await waitFor(() => expect(onAdded).toHaveBeenCalledWith(added));
      expect(order).toEqual(["reloaded", "opened"]);

      const typed = hub(async () => null, async () => ({ pickFolder: false, addWorkspace: true }), vi.fn(async () => added));
      const again = vi.fn(async () => undefined);
      const second = renderHook(() => useAddWorkspace(typed, vi.fn(), vi.fn(), again));
      act(() => second.result.current.add());
      await waitFor(() => expect(second.result.current.dialog).not.toBeNull());
      act(() => second.result.current.addSource("/srv/project"));
      act(() => second.result.current.create());
      await waitFor(() => expect(again).toHaveBeenCalledWith(added));
    });

    it("is not opened when the add was refused, and a refused open is reported", async () => {
      const refused = hub(async () => "/srv/x", undefined, vi.fn(async () => { throw new Error("no"); }));
      const onAdded = vi.fn();
      const fail = vi.fn();
      const first = renderHook(() => useAddWorkspace(refused, vi.fn(), fail, onAdded));
      act(() => first.result.current.add());
      await waitFor(() => expect(first.result.current.dialog).not.toBeNull());
      act(() => first.result.current.addSource("/srv/x"));
      act(() => first.result.current.create());
      await waitFor(() => expect(fail).toHaveBeenCalledOnce());
      expect(onAdded).not.toHaveBeenCalled();

      const port = hub(async () => "/srv/project", undefined, vi.fn(async () => added));
      const broken = new Error("cannot open");
      const failOpen = vi.fn();
      const second = renderHook(() => useAddWorkspace(port, vi.fn(async () => undefined), failOpen, async () => { throw broken; }));
      act(() => second.result.current.add());
      await waitFor(() => expect(second.result.current.dialog).not.toBeNull());
      act(() => second.result.current.addSource("/srv/project"));
      act(() => second.result.current.create());
      await waitFor(() => expect(failOpen).toHaveBeenCalledWith(broken));
    });
  });
});
