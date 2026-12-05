// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { Policy } from "./Policy";
import type { AgentPort, SandboxSettings, SessionStatus } from "../port/port";

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
});

const STATUS = { preset: "balanced", effort: "medium", toolApprovalMode: "ask" } as SessionStatus;

const BOX: SandboxSettings = {
  bash: "enforce",
  network: true,
  workspaceRoot: "/work",
  allowWrite: [],
  protectChangedFiles: true,
  effectiveWriteRoots: ["/work"],
  effectiveBash: "enforce",
  available: true,
  platform: "darwin",
  path: "/Users/you/.reasonix/config.toml",
};

function draw(calls: Partial<AgentPort> = {}) {
  const onChanged = vi.fn();
  const setApprovalMode = vi.fn(async () => {});
  let box = BOX;
  const sandbox = vi.fn(async () => box);
  const saveSandbox = vi.fn(async (s: SandboxSettings) => {
    box = s;
    return s;
  });
  const cancel = vi.fn(async () => {});
  const status = vi.fn(async () => ({ running: false }) as SessionStatus);
  const port = {
    setApprovalMode,
    sandbox,
    saveSandbox,
    cancel,
    status,
    ...calls,
  } as unknown as AgentPort;
  const view = render(<Policy port={port} status={STATUS} onChanged={onChanged} />);
  const open = () => userEvent.click(screen.getByRole("button", { name: "执行权限：询问" }));
  const option = (name: string) =>
    within(screen.getByRole("group", { name: "执行权限" })).getByRole("button", { name });
  const confirm = () => screen.getByRole("alertdialog");
  return { ...view, port, onChanged, setApprovalMode, sandbox, saveSandbox, cancel, status, open, option, confirm };
}

describe("the question asked before the sandbox comes down", () => {
  it("floats beside the row that asked it instead of deforming the list", async () => {
    const { open, option, confirm } = draw();
    await open();
    const before = screen.getByRole("group", { name: "执行权限" }).textContent;
    await userEvent.click(option("全部放行（打破沙箱）"));
    expect(confirm()).toBeTruthy();
    // The list is untouched: the question sits outside it, so no row is
    // pushed out of shape by a block of text.
    expect(screen.getByRole("group", { name: "执行权限" }).textContent).toBe(before);
    expect(within(screen.getByRole("group", { name: "执行权限" })).queryByRole("alertdialog")).toBeNull();
    // It is drawn on the body, above the menu it belongs to.
    expect(confirm().parentElement).toBe(document.body);
  });

  it("puts the focus in the question and hands it back when it is declined", async () => {
    const { open, option, confirm } = draw();
    await open();
    await userEvent.click(option("全部放行（打破沙箱）"));
    await waitFor(() => expect(document.activeElement).toBe(confirm()));
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    // The row that asked it takes the focus back, so the keyboard is where
    // the reader was.
    await waitFor(() => expect(document.activeElement).toBe(option("全部放行（打破沙箱）")));
  });

  it("closes the question first and the menu only after that", async () => {
    const { open, option } = draw();
    await open();
    await userEvent.click(option("全部放行（打破沙箱）"));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    // The menu is still there: one Escape answered the question, it did not
    // throw away the menu the reader was in.
    expect(screen.getByRole("group", { name: "执行权限" })).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("group", { name: "执行权限" })).toBeNull());
  });
});

describe("the state that stays put", () => {
  it("says so when the tier is written but this conversation still runs on the old one", async () => {
    // The receipt of a save that was written down but not applied.
    localStorage.setItem("rx-sandbox-pending-rebuild", "1");
    const { open } = draw();
    await open();
    const state = screen.getByText(/全局档位已关闭/);
    expect(state).toBeTruthy();
    // It is a state, not a remark: it stays for as long as it is true.
    expect(screen.getByRole("button", { name: "停止当前任务并立即生效" })).toBeTruthy();
  });

  it("says nothing about it when the tier is in force", async () => {
    const { open } = draw();
    await open();
    expect(screen.queryByText(/全局档位已关闭/)).toBeNull();
    expect(screen.queryByRole("button", { name: "停止当前任务并立即生效" })).toBeNull();
  });

  it("stops the work and saves again, so the tier takes effect here", async () => {
    localStorage.setItem("rx-sandbox-pending-rebuild", "1");
    const { open, cancel, saveSandbox, status } = draw();
    await open();
    await userEvent.click(screen.getByRole("button", { name: "停止当前任务并立即生效" }));
    await waitFor(() => expect(cancel).toHaveBeenCalled());
    // The save is what rebuilds the runtime, and the rebuild is what reads
    // the tier: stopping alone would leave the old boundary in place.
    await waitFor(() => expect(saveSandbox).toHaveBeenCalledTimes(1));
    expect(status).toHaveBeenCalled();
    // Once it is in force, the state line is gone.
    await waitFor(() => expect(screen.queryByText(/全局档位已关闭/)).toBeNull());
  });
});
