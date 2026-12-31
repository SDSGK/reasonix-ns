import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { reason } from "../i18n/kernel";
import type { AgentPort } from "../port/port";
import type { AutomationBoard, AutomationTask } from "../port/automation";
import { StudioIcon, type StudioIconName } from "./StudioIcon";
import { useProjectAliases } from "./projectAlias";
import { automationState, sortTasks, type AutomationRunState } from "./automationTasks";
import "./automation.css";

type Tab = "tasks" | "templates" | "runs";

const AUTO_TABS: [Tab, string][] = [["tasks", "自动化"], ["templates", "模板"], ["runs", "执行记录"]];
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
const localDateTime = (unix?: number) => {
  const d = unix ? new Date(unix * 1000) : new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const blankForm = () => ({
  name: "", prompt: "", acceptance: "", repeat: "daily", time: "09:00", atLocal: localDateTime(),
  scope: "", group: "", permission: "yolo", unattended: "default-first",
});

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path;

const ACCEPTANCE_MARK = "\n\n验收标准：\n";
const splitPrompt = (text: string) => {
  const at = text.lastIndexOf(ACCEPTANCE_MARK);
  return at >= 0 ? { prompt: text.slice(0, at), acceptance: text.slice(at + ACCEPTANCE_MARK.length) } : { prompt: text, acceptance: "" };
};

const TASK_STATES: Record<AutomationRunState, { icon: StudioIconName; label: string }> = {
  done: { icon: "success", label: "已完成" },
  paused: { icon: "pause", label: "暂停" },
  idle: { icon: "clock", label: "未执行" },
  ran: { icon: "repeat", label: "已执行 {n} 次" },
};

const RUN_STATES: Record<string, { icon: StudioIconName; label: string }> = {
  succeeded: { icon: "success", label: "成功" },
  failed: { icon: "fail", label: "失败" },
  stopped: { icon: "circleDashed", label: "已跳过" },
  running: { icon: "loading", label: "执行中" },
};

const taskWhen = (task: AutomationTask) =>
  task.repeat === "once" ? (task.atUnix ? stamp(task.atUnix * 1000) : stamp()) : task.time || "—";

/** Automation surface: scheduled unattended conversations, their templates and
 *  the retained execution history. It sits beside the left navigation instead
 *  of over it, so the reader can switch back to any conversation or surface. */
export function AutomationView({ port, onCreateWithModel, onClose, onCount, onOpenSession }: {
  port: AgentPort;
  onCreateWithModel: (workspace?: string) => void;
  onClose: () => void;
  onCount?: (n: number) => void;
  onOpenSession?: (path: string) => void;
}) {
  const [board, setBoard] = useState<AutomationBoard | null>(null);
  const [projects, setProjects] = useState<{ path: string; name: string }[]>([]);
  const aliases = useProjectAliases();
  const [tab, setTab] = useState<Tab>("tasks");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(blankForm);
  const [editing, setEditing] = useState<string | null>(null);
  const dlg = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);

  // A modal dialog gets a real ::backdrop and is centered by the browser;
  // <dialog open> is not modal, so neither the blur nor vertical centering works.
  useEffect(() => {
    const el = dlg.current;
    if (!open || !el) return;
    el.style.transform = "";
    try { if (!el.open) el.showModal(); }
    catch { el.setAttribute("open", ""); }
    return () => { try { if (el.open) el.close(); } catch { el.removeAttribute("open"); } };
  }, [open]);

  const dragStart = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    drag.current = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const dragMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current, el = dlg.current;
    if (!d || !el) return;
    d.dx += e.clientX - d.x; d.dy += e.clientY - d.y;
    d.x = e.clientX; d.y = e.clientY;
    el.style.transform = `translate(${d.dx}px, ${d.dy}px)`;
  };

  const refresh = useCallback(() => port.automations().then((b) => { setBoard(b); onCount?.(b.count); }).catch((e) => setError(reason(e))), [port, onCount]);
  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 15000);
    return () => window.clearInterval(id);
  }, [refresh]);
  useEffect(() => {
    void Promise.all([
      port.workspaces().catch(() => null),
      port.schedules().catch(() => null),
    ]).then(([ws, sched]) => {
      const map = new Map<string, string>();
      for (const row of ws?.recents ?? []) map.set(row.path, row.name);
      for (const f of sched?.folders ?? []) if (!map.has(f.path)) map.set(f.path, f.name);
      if (ws?.current && !map.has(ws.current)) map.set(ws.current, folderName(ws.current));
      setProjects([...map].map(([path, name]) => ({ path, name })));
    });
  }, [port]);

  const openNew = () => { setForm(blankForm()); setEditing(null); setOpen(true); };
  const openEdit = (task: AutomationTask) => {
    const parts = splitPrompt(task.prompt);
    setForm({
      ...blankForm(), name: task.name, prompt: parts.prompt, acceptance: parts.acceptance,
      repeat: task.repeat || "daily", time: task.time || "09:00",
      atLocal: task.repeat === "once" && task.atUnix ? localDateTime(task.atUnix) : localDateTime(),
      scope: task.scope || "", group: task.group || "", permission: task.permission || "yolo",
      unattended: task.unattended || "default-first",
    });
    setEditing(task.id);
    setOpen(true);
  };
  const closeDialog = () => { setOpen(false); setEditing(null); };

  const submit = async () => {
    if (!form.name.trim() || !form.prompt.trim()) {
      setError(t("请填写任务名称和提示词"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { atLocal, acceptance, ...rest } = form;
      const atUnix = form.repeat === "once" ? Math.floor(new Date(atLocal).getTime() / 1000) : undefined;
      const criteria = acceptance.trim();
      const prompt = criteria ? `${form.prompt.trim()}\n\n验收标准：\n${criteria}` : form.prompt;
      const payload = { ...rest, prompt, ...(atUnix && Number.isFinite(atUnix) ? { atUnix } : {}) };
      if (editing) await port.updateAutomation(editing, payload);
      else await port.createAutomation(payload);
      closeDialog();
      setForm(blankForm());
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
    try { setBoard(await port.automationAction(id, verb, enabled)); }
    catch (e) { setError(reason(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="automation-view" role="region" aria-label={t("自动化")}>
      <header className="automation-head">
        <div>
          <h1>{t("自动化")}</h1>
          <p>{t("按计划自动启动 Agent 工作，并集中查看每次执行结果。")}</p>
        </div>
        <button type="button" className="automation-new" data-action="automation.new" onClick={openNew}>
          <StudioIcon name="plus" />{t("新建自动化")}
        </button>
        <button type="button" className="automation-close" data-action="automation.close" aria-label={t("关闭")} title={t("关闭")} onClick={onClose}>
          <StudioIcon name="close" aria-hidden="true" />
        </button>
      </header>

      <div className="automation-tabs" role="tablist">
        {AUTO_TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} data-tab={id} data-action="automation.tab" onClick={() => setTab(id)}>{t(label)}</button>
        ))}
        <span className="automation-count">{board?.count ?? 0}</span>
      </div>
      {error && <p className="automation-error" role="alert">{error}</p>}

      <div className="automation-body">
        {tab === "tasks" && (
          <div className="automation-list-wrap">
            {board?.tasks.length ? (
              <ul className="automation-list">
                {sortTasks(board.tasks as AutomationTask[]).map((task) => {
                  const state = automationState(task);
                  const badge = TASK_STATES[state];
                  const runs = task.runCount ?? 0;
                  return (
                    <li key={task.id} data-task={task.id} data-state={state} data-enabled={task.enabled ? "on" : "off"}>
                      <div className="automation-task-main">
                        <b>{task.name}<span className="automation-state" data-state={state}>
                          <StudioIcon name={badge.icon} aria-hidden="true" />{state === "ran" ? t(badge.label, { n: runs }) : t(badge.label)}
                        </span></b>
                        <small>{t(REPEAT.find(([k]) => k === task.repeat)?.[1] ?? "每天")} · {taskWhen(task)} · {task.permission === "yolo" ? t("允许完全访问（打破沙箱）") : t("按权限询问")}{(state === "paused" || state === "done") && runs > 0 ? ` · ${t("已执行 {n} 次", { n: runs })}` : ""}</small>
                        <span>{task.prompt}</span>
                      </div>
                      <div className="automation-task-actions">
                        <button type="button" disabled={busy} data-action="automation.run-now" onClick={() => void action(task.id, "run")}>{t("立即执行")}</button>
                        {state !== "done" && (
                          <button type="button" disabled={busy} data-action="automation.toggle" title={task.enabled ? t("暂停任务") : t("恢复任务")}
                            onClick={() => void action(task.id, "toggle", !task.enabled)}>{task.enabled ? t("暂停") : t("恢复")}</button>
                        )}
                        <button type="button" disabled={busy} data-action="automation.edit" onClick={() => openEdit(task)}>{t("common.edit")}</button>
                        <button type="button" disabled={busy} data-action="automation.delete" onClick={() => void action(task.id, "delete")}>{t("common.delete")}</button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="automation-empty">
                <StudioIcon name="clock" />
                <b>{t("还没有自动化")}</b>
                <span>{t("使用右上角的新建自动化按钮配置第一个自动执行计划。")}</span>
              </div>
            )}
          </div>
        )}

        {tab === "templates" && (
          <ul className="automation-templates">
            {TEMPLATES.map((tpl) => (
              <li key={tpl.name}>
                <div><b>{t(tpl.name)}</b><span>{tpl.prompt}</span></div>
                <button type="button" data-action="automation.template-use" onClick={() => { setForm({ ...blankForm(), name: t(tpl.name), prompt: tpl.prompt }); setEditing(null); setOpen(true); }}>{t("使用模板")}</button>
              </li>
            ))}
          </ul>
        )}

        {tab === "runs" && (
          <ul className="automation-runs">
            {(board?.executions ?? []).map((ex) => {
              const run = RUN_STATES[ex.status] ?? { icon: "circle", label: ex.status };
              return (
              <li key={ex.id} data-status={ex.status}>
                <b>{ex.taskName}</b>
                <small className="automation-run-meta">
                  <span className="automation-run-state" data-status={ex.status}><StudioIcon name={run.icon} aria-hidden="true" />{t(run.label)}</span>
                  {" · "}{stamp(ex.startedAt)}
                </small>
                {ex.summary && <span className="automation-run-summary">{ex.summary}</span>}
                {ex.sessionPath && onOpenSession && (
                  <button type="button" data-action="automation.run-open" onClick={() => onOpenSession(ex.sessionPath!)}>{t("打开对话")}</button>
                )}
              </li>
              );
            })}
            {!(board?.executions.length) && <li className="automation-none">{t("还没有执行记录")}</li>}
          </ul>
        )}
      </div>

      {open && (
        <dialog ref={dlg} className="session-rename-dialog automation-dialog" aria-label={t(editing ? "编辑自动化" : "新建自动化")}
          onCancel={(e) => { e.preventDefault(); closeDialog(); }}>
          <header data-action-pointerdown="automation.drag" data-action-pointermove="automation.drag" data-action-pointerup="automation.drag"
            onPointerDown={dragStart} onPointerMove={dragMove} onPointerUp={() => { drag.current = null; }}>
            <h2>{t(editing ? "编辑自动化" : "新建自动化")}</h2>
          </header>
          <input data-action="automation.name" data-testid="automation-name" placeholder={t("输入任务名称")} value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <textarea className="compose automation-prompt" data-action="automation.prompt" data-testid="automation-prompt" placeholder={t("添加提示词")}
            value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} />
          <label className="automation-acceptance">
            {t("验收标准")}
            <input data-action="automation.acceptance" data-testid="automation-acceptance" placeholder={t("怎样算完成（可选）")} value={form.acceptance}
              onChange={(e) => setForm({ ...form, acceptance: e.target.value })} />
          </label>
          <div className="automation-fields">
            <label>{t("重复")}
              <select data-action="automation.repeat" data-testid="automation-repeat" value={form.repeat} onChange={(e) => setForm({ ...form, repeat: e.target.value })}>
                {REPEAT.map(([k, label]) => <option key={k} value={k}>{t(label)}</option>)}
              </select>
            </label>
            {form.repeat === "once" ? (
              <label>{t("执行日期")}
                <input type="datetime-local" data-action="automation.at" data-testid="automation-at" value={form.atLocal} onChange={(e) => setForm({ ...form, atLocal: e.target.value })} />
              </label>
            ) : (
              <label>{t("时间")}
                <input type="time" data-action="automation.time" data-testid="automation-time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
              </label>
            )}
            <label>{t("项目范围")}
              <select data-action="automation.scope" data-testid="automation-scope" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })}>
                <option value="">{t("自动化目录（默认）")}</option>
                {projects.map((p) => <option key={p.path} value={p.path}>{aliases[p.path] || p.name}</option>)}
              </select>
            </label>
          </div>
          <div className="automation-fields">
            <label>{t("执行权限")}
              <select data-action="automation.permission" data-testid="automation-permission" value={form.permission} onChange={(e) => setForm({ ...form, permission: e.target.value })}>
                <option value="yolo">{t("允许完全访问（打破沙箱）")}</option>
                <option value="ask">{t("按权限询问")}</option>
              </select>
            </label>
            <label>{t("无人值守")}
              <select data-action="automation.unattended" value={form.unattended} onChange={(e) => setForm({ ...form, unattended: e.target.value })}>
                <option value="default-first">{t("小问题选默认项继续")}</option>
                <option value="stop">{t("遇关键决策主动停下")}</option>
              </select>
            </label>
          </div>
          <footer>
            <button type="button" className="session-rename-auto automation-assist" data-action="automation.assist"
              onClick={() => { closeDialog(); onCreateWithModel(board?.workspace); }}>
              {t("不知道如何创建？开启对话让 Studio 帮你创建")}
            </button>
            <button type="button" data-action="automation.cancel" onClick={closeDialog}>{t("common.cancel")}</button>
            <button type="button" className="session-rename-save" data-action="automation.submit" disabled={busy} onClick={() => void submit()}>{t(editing ? "common.save" : "创建")}</button>
          </footer>
        </dialog>
      )}
    </div>
  );
}
