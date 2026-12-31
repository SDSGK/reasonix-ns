// Studio automations: unattended scheduled conversations, each run in its own
// session so desktop and phone both see the result.

export interface AutomationTask {
  id: string;
  name: string;
  prompt: string;
  repeat: string; // once, hourly, daily, weekly
  time: string; // HH:MM local
  atUnix?: number;
  scope: string;
  permission: string; // yolo (full, breaks sandbox) or ask
  unattended: string; // default-first or stop
  group?: string;
  enabled: boolean;
  createdAt: number | string;
  lastRunAt?: number | string;
  runCount?: number;
}

export interface AutomationExecution {
  id: string;
  taskId: string;
  taskName: string;
  sessionPath?: string;
  status: string; // running, succeeded, stopped, failed
  summary?: string;
  startedAt: number | string;
  endedAt?: number | string;
}

export interface AutomationBoard {
  tasks: AutomationTask[];
  executions: AutomationExecution[];
  count: number;
  /** Folder a task runs in when it names no project scope. */
  workspace?: string;
}

/** Template text shown in a fresh conversation when the person asks Studio to
 *  build an automation for them. Filling the core fields lets the model create
 *  the schedule autonomously. */
export const AUTOMATION_TEMPLATE_PROMPT = `帮我创建一个定时自动化任务，请按下面填写的信息用自动化工具创建：

- 任务名称：
- 执行频率（每天 / 每小时 / 每周 / 仅一次）：
- 执行时间（HH:MM）：
- 项目范围（工作区路径，留空表示自动化目录）：
- 权限：默认全部放行（打破沙箱）
- 无人值守策略：小问题选默认第一项继续推进，遇到高风险或关键决策主动停下
- 任务内容：
- 完成标准：

填好后直接创建，不需要再向我逐项确认。`;
