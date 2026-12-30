import { useCallback, useEffect, useState } from "react";
import { t } from "../i18n";
import { reason } from "../i18n/kernel";
import type { AgentPort } from "../port/port";
import type { AutomationBoard, AutomationTask } from "../port/automation";
import { StudioIcon } from "./StudioIcon";
import "./automation.css";

type Tab = "tasks" | "templates" | "runs";

const REPEAT: [string, string][] = [
  ["daily", "每天"], ["hourly", "每小时"],
  ["weekly", "每周"], ["once", "仅一次"],
];

const TEMPLATES: { name: string; prompt: string }[] = [
  { name: "每日构建检查", prompt: "检查当前工作区的构建与测试状态，汇总失败项并给出修复建议。" },
  { name: "每日进展汇总", prompt: "整理过去 24 小时的改动与待办，生成简短的进展摘要。" },
  { name: "每周依赖安全扫描", prompt: "扫描项目依赖的已知安全问题与可升级项，按风险排序输出。" },
];

const stamp = (v?: number | string) => {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};

/** Full-screen automation surface: scheduled unattended conversations, their
 *  templates and the retained execution history. */
export function AutomationView({ port, onClose, onCreateWithModel, onOpenSession }: {
  port: AgentPort;
  onClose: () => void;
  /** Opens a new conversation pre-filled with the automation template prompt. */
  onCreateWithModel: () => void;
  /** Opens one execution's conversation by its session path. */
  onOpenSession?: (path: string) => void;
}) {
  const [board, setBoard] = useState<AutomationBoard | null>(null);
  const [tab, setTab] = useState<Tab>("tasks");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", prompt: "", repeat: "daily", time: "09:00", scope: "", group: "", permission: "yolo", unattended: "default-first" });

  const refresh = useCallback(() => port.automations().then(setBoard).catch((e) => setError(reason(e))), [port]);
  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 15000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const create = async () => {
    if (!form.name.trim() || !form.prompt.trim()) {
      setError(t("请填写任务名称和提示词"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await port.createAutomation(form);
      setOpen(false);
      setForm({ name: "", prompt: "", repeat: "daily", time: "09:00", scope: "", group: "", permission: "yolo", unattended: "default-first" });
      setTab("tasks");
      await refresh();
    } catch (e) {
      setError(reason(e));
    } finally {
      setBusy(false);
    }
  };
  const action = async (id: string, verb: "toggle" | "delete" | "run", enabled?: boolean) => {
    setBusy(true);
    setError("");
    try {
      setBoard(await port.automationAction(id, verb, enabled));
    } catch (e) {
      setError(reason(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="automation-view" role="dialog" aria-label={t("自动化")} aria-modal="true">
      <header className="automation-head">
        <div>
          <h1>{t("自动化")}</h1>
          <p>{t("按计划自动启动 Agent 工作，并集中查看每次执行结果。")}</p>
        </div>
        <button type="button" className="automation-new" data-action="新建自动化" onClick={() => setOpen(true)}>
          <StudioIcon name="plus" />{t("新建自动化")}
        </button>
        <button type="button" className="automation-close" data-action="automation.close" aria-label={t("common.close")} onClick={onClose}>
          <StudioIcon name="close" />
        </button>
      </header>

      <div className="automation-tabs" role="tablist">
        {([["tasks", "自动化"], ["templates", "模板"], ["runs", "执行记录"]] as [Tab, string][]).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} data-tab={id} onClick={() => setTab(id)}>{t(label)}</button>
        ))}
        <span className="automation-count">{board?.count ?? 0}</span>
      </div>
      {error && <p className="automation-error" role="alert">{error}</p>}

      <div className="automation-body">
        {tab === "tasks" && (
          <div className="automation-empty">
            <StudioIcon name="clock" />
            <b>{board?.tasks.length ? t("自动执行计划") : t("还没有自动化")}</b>
            <span>{board?.tasks.length ? t("每次触发都会新建一个独立对话，并在手机端同步显示。") : t("使用右上角的新建自动化按钮配置第一个自动执行计划。")}</span>
            <ul className="automation-list">
              {(board?.tasks ?? []).map((task: AutomationTask) => (
                <li key={task.id} data-task={task.id}>
                  <div className="automation-task-main">
                    <b>{task.name}</b>
                    <small>{t(REPEAT.find(([k]) => k === task.repeat)?.[1] ?? "每天")} · {task.time} · {task.permission === "yolo" ? t("允许完全访问（打破沙箱）") : t("按权限询问")} · {t("已执行 {n} 次", { n: task.runCount ?? 0 })}</small>
                    <span>{task.prompt}</span>
                  </div>
                  <div className="automation-task-actions">
                    <button type="button" disabled={busy} onClick={() => void action(task.id, "run")}>{t("立即执行")}</button>
                    <button type="button" disabled={busy} onClick={() => void action(task.id, "toggle", !task.enabled)}>{task.enabled ? t("暂停") : t("恢复")}</button>
                    <button type="button" disabled={busy} onClick={() => void action(task.id, "delete")}>{t("common.delete")}</button>
                  </div>
                </li>
              ))}
            </ul>
            <button type="button" className="automation-assist" data-action="automation.assist" onClick={onCreateWithModel}>
              {t("不知道如何创建？开启对话让 Studio 帮你创建")}
            </button>
          </div>
        )}

        {tab === "templates" && (
          <ul className="automation-templates">
            {TEMPLATES.map((tpl) => (
              <li key={tpl.name}>
                <b>{t(tpl.name)}</b>
                <span>{tpl.prompt}</span>
                <button type="button" onClick={() => { setForm((f) => ({ ...f, name: t(tpl.name), prompt: tpl.prompt })); setOpen(true); }}>{t("使用模板")}</button>
              </li>
            ))}
          </ul>
        )}

        {tab === "runs" && (
          <ul className="automation-runs">
            {(board?.executions ?? []).map((ex) => (
              <li key={ex.id} data-status={ex.status}>
                <b>{ex.taskName}</b>
                <small>{stamp(ex.startedAt)} · {ex.status}</small>
                {ex.summary && <span className="automation-run-summary">{ex.summary}</span>}
                {ex.sessionPath && onOpenSession && (
                  <button type="button" onClick={() => onOpenSession(ex.sessionPath!)}>{t("打开对话")}</button>
                )}
              </li>
            ))}
            {!(board?.executions.length) && <li className="automation-none">{t("还没有执行记录")}</li>}
          </ul>
        )}
      </div>

      {open && (
        <div className="automation-modal" role="dialog" aria-label={t("新建自动化")}>
          <div className="automation-card">
            <div className="automation-card-head">
              <h2>{t("新建自动化")}</h2>
              <button type="button" aria-label={t("common.close")} onClick={() => setOpen(false)}><StudioIcon name="close" /></button>
            </div>
            <input className="automation-input" data-testid="automation-name" placeholder={t("输入任务名称")}
              value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <div className="automation-prompt-box">
              <textarea data-testid="automation-prompt" placeholder={t("添加提示词")}
                value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} />
              <div className="automation-prompt-foot">
                <span className="automation-group">
                  <select aria-label={t("选择分组")} value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })}>
                    <option value="">{t("选择分组")}</option>
                  </select>
                  <select data-testid="automation-permission" aria-label={t("执行权限")} value={form.permission}
                    onChange={(e) => setForm({ ...form, permission: e.target.value })}>
                    <option value="yolo">{t("允许完全访问（打破沙箱）")}</option>
                    <option value="ask">{t("按权限询问")}</option>
                  </select>
                </span>
              </div>
            </div>
            <div className="automation-fields">
              <label>{t("重复")}
                <select data-testid="automation-repeat" value={form.repeat} onChange={(e) => setForm({ ...form, repeat: e.target.value })}>
                  {REPEAT.map(([k, label]) => <option key={k} value={k}>{t(label)}</option>)}
                </select>
              </label>
              <label>{t("时间")}
                <input type="time" data-testid="automation-time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
              </label>
              <label>{t("项目范围")}
                <input data-testid="automation-scope" placeholder={t("留空表示当前工作区")} value={form.scope}
                  onChange={(e) => setForm({ ...form, scope: e.target.value })} />
              </label>
            </div>
            <p className="automation-note"><StudioIcon name="phone" />{t("如何获取手机通知？执行对话会自动出现在手机端任务列表中。")}</p>
            <button type="button" className="automation-assist" onClick={() => { setOpen(false); onCreateWithModel(); }}>
              {t("不知道如何创建？开启对话让 Studio 帮你创建")}
            </button>
            <div className="automation-card-actions">
              <button type="button" onClick={() => setOpen(false)}>{t("common.cancel")}</button>
              <button type="button" className="primary" data-action="automation.submit" disabled={busy} onClick={() => void create()}>{t("创建")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
