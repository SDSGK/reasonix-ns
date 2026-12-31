// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "./testkit";
import { AutomationView } from "./AutomationView";
import { resetProjectAlias, setProjectAlias } from "./projectAlias";
import type { AgentPort } from "../port/port";
import type { AutomationBoard } from "../port/automation";

afterEach(cleanup);

const empty: AutomationBoard = { tasks: [], executions: [], count: 0, workspace: "/home/me/automations" };
const filled: AutomationBoard = {
  count: 1,
  workspace: "/home/me/automations",
  tasks: [{ id: "auto-1", name: "夜间构建", prompt: "检查构建", repeat: "daily", time: "23:00", scope: "/work/app",
    permission: "yolo", unattended: "default-first", enabled: true, createdAt: 1_790_000_000_000, runCount: 2 }],
  executions: [{ id: "run-1", taskId: "auto-1", taskName: "夜间构建", status: "succeeded",
    summary: "全部通过", startedAt: 1_790_000_000_000, sessionPath: "/sessions/a.jsonl" }],
};

function draw(board: AutomationBoard = empty) {
  const port = {
    automations: vi.fn(async () => board),
    workspaces: vi.fn(async () => ({ current: "/work/app", canSwitch: false, canIsolate: false, recents: [{ path: "/work/app", name: "app" }] })),
    schedules: vi.fn(async () => ({ pausedAll: false, folders: [], policy: { minIntervalMinutes: 60, maxSchedules: 8, globalTokensDay: 1, expiryDays: 30 }, schedules: [], runs: [] })),
    createAutomation: vi.fn(async (task) => ({ ...task, id: "auto-2", enabled: true })),
    automationAction: vi.fn(async () => filled),
  } as unknown as AgentPort;
  const onCreateWithModel = vi.fn();
  const onOpenSession = vi.fn();
  const onClose = vi.fn();
  render(<AutomationView port={port} onCreateWithModel={onCreateWithModel} onClose={onClose} onOpenSession={onOpenSession} />);
  return { port, onCreateWithModel, onOpenSession, onClose };
}

describe("automation surface", () => {
  it("shows the task count and the model-assisted creation entry", async () => {
    const { onCreateWithModel } = draw(filled);
    expect(await screen.findByText("夜间构建")).toBeTruthy();
    expect(screen.getByText("1")).toBeTruthy();
    expect(screen.getByText(/允许完全访问（打破沙箱）/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "新建自动化" }));
    fireEvent.click(document.querySelector(".automation-dialog footer .session-rename-auto") as HTMLButtonElement);
    expect(onCreateWithModel).toHaveBeenCalledTimes(1);
    expect(onCreateWithModel).toHaveBeenCalledWith("/home/me/automations");
  });

  it("closes from its own button and lets the left navigation stay visible", async () => {
    const { onClose } = draw();
    await screen.findByText(/还没有自动化/);
    const close = document.querySelector<HTMLButtonElement>('[data-action="automation.close"]')!;
    expect(close.getAttribute("aria-label")).toBe("关闭");
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    const css = import.meta.glob("./automation.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    expect(css["./automation.css"]).toMatch(/\.automation-view \{[^}]*position:\s*absolute/);
    expect(css["./automation.css"]).not.toMatch(/\.automation-view \{[^}]*position:\s*fixed/);
  });

  it("creates a task with full access outside the sandbox by default", async () => {
    const { port } = draw();
    fireEvent.click(screen.getByRole("button", { name: "新建自动化" }));
    const perm = screen.getByTestId("automation-permission") as HTMLSelectElement;
    expect(perm.value).toBe("yolo");
    const scope = screen.getByTestId("automation-scope") as HTMLSelectElement;
    expect(scope.tagName).toBe("SELECT");
    expect(scope.value).toBe("");
    expect(scope.options[scope.selectedIndex].textContent).toBe("自动化目录（默认）");
    expect((screen.getByTestId("automation-prompt") as HTMLTextAreaElement).className).toContain("compose");
    expect(document.querySelector(".automation-dialog footer .session-rename-auto")?.textContent).toContain("不知道如何创建");
    expect(document.querySelector(".automation-dialog .automation-note")).toBeNull();
    expect(document.querySelector(".automation-view .session-rename-close")).toBeNull();
    expect(document.querySelector(".automation-dialog .session-rename-close")).toBeNull();
    expect(document.querySelector(".automation-body .automation-assist")).toBeNull();
    const css = import.meta.glob(["./automation.css", "../styles/session-rename.css"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const rules = Object.values(css).join("\n");
    expect(rules).toMatch(/\.automation-dialog::backdrop \{[^}]*backdrop-filter:\s*blur\(/);
    expect(rules).toMatch(/\.automation-dialog select \{[^}]*text-align:\s*center/);
    expect(rules).toMatch(/\.automation-dialog select \{[^}]*appearance:\s*none/);
    expect(rules).toMatch(/::-webkit-calendar-picker-indicator[\s\S]*?position:\s*absolute/);
    expect(rules).toMatch(/color-scheme:\s*dark;/);
    expect(rules).toMatch(/\.automation-dialog header \{ cursor:\s*move/);
    fireEvent.change(screen.getByTestId("automation-repeat"), { target: { value: "once" } });
    expect(screen.getByTestId("automation-at")).toBeTruthy();
    fireEvent.change(screen.getByTestId("automation-repeat"), { target: { value: "daily" } });
    fireEvent.change(screen.getByTestId("automation-name"), { target: { value: "每日巡检" } });
    fireEvent.change(screen.getByTestId("automation-prompt"), { target: { value: "检查服务状态" } });
    fireEvent.click(screen.getByRole("button", { name: "创建" }));
    await vi.waitFor(() => expect(port.createAutomation).toHaveBeenCalledWith(expect.objectContaining({
      name: "每日巡检", prompt: "检查服务状态", permission: "yolo",
    })));
  });

  it("stores acceptance criteria with the prompt on manual creation", async () => {
    const { port } = draw();
    fireEvent.click(screen.getByRole("button", { name: "新建自动化" }));
    fireEvent.change(screen.getByTestId("automation-name"), { target: { value: "每日巡检" } });
    fireEvent.change(screen.getByTestId("automation-prompt"), { target: { value: "检查服务状态" } });
    fireEvent.change(screen.getByTestId("automation-acceptance"), { target: { value: "服务全部在线" } });
    fireEvent.click(screen.getByRole("button", { name: "创建" }));
    await vi.waitFor(() => expect(port.createAutomation).toHaveBeenCalledWith(expect.objectContaining({
      name: "每日巡检", prompt: "检查服务状态\n\n验收标准：\n服务全部在线",
    })));
    expect((port.createAutomation as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]).not.toHaveProperty("acceptance");
  });

  it("shows a project alias before its folder name in the scope picker", async () => {
    setProjectAlias("/work/app", "主项目");
    try {
      draw();
      await screen.findByText(/还没有自动化/);
      fireEvent.click(screen.getByRole("button", { name: "新建自动化" }));
      const scope = screen.getByTestId("automation-scope") as HTMLSelectElement;
      await vi.waitFor(() => expect([...scope.options].some((o) => o.textContent === "主项目")).toBe(true));
      expect([...scope.options].some((o) => o.textContent === "app")).toBe(false);
    } finally {
      resetProjectAlias("/work/app");
    }
  });

  it("lists execution history and opens the run's own conversation", async () => {
    const { onOpenSession } = draw(filled);
    await screen.findByText("夜间构建");
    fireEvent.click(screen.getByRole("tab", { name: "执行记录" }));
    expect(screen.getByText("全部通过")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "打开对话" }));
    expect(onOpenSession).toHaveBeenCalledWith("/sessions/a.jsonl");
  });
});
