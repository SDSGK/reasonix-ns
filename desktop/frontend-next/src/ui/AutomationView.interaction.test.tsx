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
    updateAutomation: vi.fn(async (id, task) => ({ ...task, id, enabled: true })),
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
    expect(rules).toMatch(/\.automation-dialog input, \.automation-dialog select \{[^}]*height:\s*36px/);
    expect(rules).toMatch(/\.automation-dialog input\[type="time"\],[\s\S]*?height:\s*36px/);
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

  it("edits a task and keeps the acceptance criteria split from its prompt", async () => {
    const board: AutomationBoard = {
      ...filled,
      tasks: [{ ...filled.tasks[0]!, prompt: "检查构建\n\n验收标准：\n全部通过" }],
    };
    const { port } = draw(board);
    await screen.findByText("夜间构建");
    fireEvent.click(document.querySelector('[data-action="automation.edit"]') as HTMLButtonElement);
    expect(screen.getByRole("dialog", { name: "编辑自动化" })).toBeTruthy();
    expect((screen.getByTestId("automation-name") as HTMLInputElement).value).toBe("夜间构建");
    expect((screen.getByTestId("automation-prompt") as HTMLTextAreaElement).value).toBe("检查构建");
    expect((screen.getByTestId("automation-acceptance") as HTMLInputElement).value).toBe("全部通过");
    expect((screen.getByTestId("automation-scope") as HTMLSelectElement).value).toBe("/work/app");
    expect(screen.getByRole("button", { name: "保存" })).toBeTruthy();
    fireEvent.change(screen.getByTestId("automation-name"), { target: { value: "改后巡检" } });
    fireEvent.change(screen.getByTestId("automation-acceptance"), { target: { value: "服务在线" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await vi.waitFor(() => expect(port.updateAutomation).toHaveBeenCalledWith("auto-1", expect.objectContaining({
      name: "改后巡检", prompt: "检查构建\n\n验收标准：\n服务在线", scope: "/work/app", repeat: "daily", time: "23:00",
    })));
    expect(port.createAutomation).not.toHaveBeenCalled();
  });

  it("lists execution history and opens the run's own conversation", async () => {
    const { onOpenSession } = draw(filled);
    await screen.findByText("夜间构建");
    fireEvent.click(screen.getByRole("tab", { name: "执行记录" }));
    expect(screen.getByText("全部通过")).toBeTruthy();
    const badge = document.querySelector('.automation-run-state[data-status="succeeded"]')!;
    expect(badge.textContent).toContain("成功");
    expect(badge.querySelector("svg")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "打开对话" }));
    expect(onOpenSession).toHaveBeenCalledWith("/sessions/a.jsonl");
  });

  it("badges each task state, orders by next run with completed one-offs last, and hides pause on a done one-off", async () => {
    const now = new Date();
    const at = (hours: number) => {
      const d = new Date(now.getTime() + hours * 3600_000 + 60_000);
      return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    };
    const board: AutomationBoard = {
      ...filled, count: 4,
      tasks: [
        { id: "done", name: "一次性", prompt: "跑完", repeat: "once", time: "09:00", atUnix: 1, scope: "", permission: "yolo", unattended: "default-first", enabled: true, createdAt: 1, runCount: 1 },
        { id: "daily", name: "每天跑", prompt: "做事", repeat: "daily", time: at(2), scope: "", permission: "yolo", unattended: "default-first", enabled: true, createdAt: 2, runCount: 2 },
        { id: "idle", name: "没跑过", prompt: "做事", repeat: "daily", time: at(1), scope: "", permission: "yolo", unattended: "default-first", enabled: true, createdAt: 3 },
        { id: "paused", name: "暂停了", prompt: "做事", repeat: "daily", time: at(3), scope: "", permission: "yolo", unattended: "default-first", enabled: false, createdAt: 4 },
      ],
      executions: [],
    };
    draw(board);
    await screen.findByText("一次性");
    const rows = [...document.querySelectorAll<HTMLElement>(".automation-list li[data-task]")];
    expect(rows.map((r) => r.dataset.task)).toEqual(["idle", "daily", "paused", "done"]);
    const done = document.querySelector<HTMLElement>('[data-task="done"]')!;
    expect(done.querySelector(".automation-state")!.textContent).toContain("已完成");
    expect(done.querySelector('[data-action="automation.toggle"]')).toBeNull();
    expect(document.querySelector('[data-task="idle"] .automation-state')!.textContent).toContain("未执行");
    expect(document.querySelector('[data-task="daily"] .automation-state')!.textContent).toContain("已执行 2 次");
    const paused = document.querySelector<HTMLElement>('[data-task="paused"]')!;
    expect(paused.querySelector(".automation-state")!.textContent).toContain("暂停");
    expect(paused.querySelector('[data-action="automation.toggle"]')!.textContent).toBe("恢复");
  });

  it("lays templates out two per row in a narrower column", async () => {
    draw();
    await screen.findByText(/还没有自动化/);
    fireEvent.click(screen.getByRole("tab", { name: "模板" }));
    const css = import.meta.glob("./automation.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    expect(css["./automation.css"]).toMatch(/\.automation-templates \{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
    expect(css["./automation.css"]).toMatch(/\.automation-templates \{[^}]*max-width:\s*820px/);
    expect(css["./automation.css"]).toMatch(/\.automation-templates \{[^}]*margin:\s*0 auto/);
    expect(document.querySelectorAll(".automation-templates li")).toHaveLength(3);
  });
});
