// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearFileClipboard, useFileOps } from "./useFileOps";
import type { AgentPort } from "../port/port";

afterEach(() => { cleanup(); vi.restoreAllMocks(); clearFileClipboard(); });

function Probe({ port, root }: { port: AgentPort; root: string }) {
  const ops = useFileOps(port, root);
  return <div>
    <button data-action="op" onClick={() => ops.onFileOp("copy", "a.md")}>op</button>
    <button data-action="paste" onClick={() => ops.onPaste("dest")}>paste</button>
    <span data-testid="canPaste">{String(ops.canPaste)}</span>
  </div>;
}

const portWith = (op = vi.fn()) => ({ workspaceOp: op }) as unknown as AgentPort;

describe("file-tree operations", () => {
  it("copies a path into the clipboard and pastes it as a copy", async () => {
    const op = vi.fn().mockResolvedValue({ action: "copy", path: "a.md", to: "dest/a.md" });
    const view = render(<Probe port={portWith(op)} root="/proj" />);
    act(() => { view.container.querySelector<HTMLButtonElement>('[data-action="op"]')!.click(); });
    expect(view.container.querySelector('[data-testid="canPaste"]')!.textContent).toBe("true");
    await act(async () => { view.container.querySelector<HTMLButtonElement>('[data-action="paste"]')!.click(); });
    expect(op).toHaveBeenCalledWith({ action: "copy", path: "a.md", to: "dest/a.md" }, "/proj");
  });

  it("confirms before deleting and escalates to a permanent delete if trash failed", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const op = vi.fn()
      .mockResolvedValueOnce({ action: "delete", path: "a.md", conflict: true })
      .mockResolvedValueOnce({ action: "delete", path: "a.md", purged: true });
    function Del() {
      const ops = useFileOps(portWith(op), "/proj");
      return <button onClick={() => ops.onFileOp("delete", "a.md")}>del</button>;
    }
    const view = render(<Del />);
    await act(async () => { view.container.querySelector("button")!.click(); });
    expect(confirm).toHaveBeenCalled();
    await vi.waitFor(() => expect(op).toHaveBeenCalledTimes(2));
    expect(op.mock.calls[1][0]).toMatchObject({ action: "delete", permanent: true });
  });

  it("does nothing when the person declines the delete", () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const op = vi.fn();
    function Del() {
      const ops = useFileOps(portWith(op), "/proj");
      return <button onClick={() => ops.onFileOp("delete", "a.md")}>del</button>;
    }
    const view = render(<Del />);
    view.container.querySelector("button")!.click();
    expect(op).not.toHaveBeenCalled();
  });
});

describe("new file", () => {
  it("creates an empty file at the workspace root from an empty path", async () => {
    const prompt = vi.spyOn(window, "prompt").mockReturnValue("notes.md");
    const op = vi.fn().mockResolvedValue({ action: "touch", path: "notes.md" });
    function New() {
      const ops = useFileOps(portWith(op), "/proj");
      return <button onClick={() => ops.onFileOp("touch", "")}>new</button>;
    }
    const view = render(<New />);
    await act(async () => { view.container.querySelector("button")!.click(); });
    expect(prompt).toHaveBeenCalled();
    expect(op).toHaveBeenCalledWith({ action: "touch", path: "", name: "notes.md" }, "/proj");
  });

  it("creates inside a folder when the row is a folder (trailing slash)", async () => {
    vi.spyOn(window, "prompt").mockReturnValue("a.md");
    const op = vi.fn().mockResolvedValue({ action: "touch", path: "docs/a.md" });
    function New() {
      const ops = useFileOps(portWith(op), "/proj");
      return <button onClick={() => ops.onFileOp("touch", "docs/")}>new</button>;
    }
    const view = render(<New />);
    await act(async () => { view.container.querySelector("button")!.click(); });
    expect(op).toHaveBeenCalledWith({ action: "touch", path: "docs", name: "a.md" }, "/proj");
  });
});
