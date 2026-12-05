import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { StudioIcon } from "./StudioIcon";
import { reason } from "../i18n/kernel";
import type { AgentPort, SessionStatus } from "../port/port";
import { useDismiss } from "./dismiss";
import { PERMISSION_ROWS, approvalName, type PermissionRow } from "./approvals";
import { AllowAllConfirm, applyChoice, applyNow as applyNowNow, clearPending, pendingRebuild } from "./allowAll";

// Permission is one boundary, not a catch-all for every way a turn can run.
// Work strategy and model effort live in their own controls beside this one.
interface Props {
  port: AgentPort;
  status: SessionStatus | null;
  onChanged: () => void;
  onBoundary?: () => void;
}

// The two groups a choice falls into, each with the note that says what the
// group still holds: the pair that asks, and the pair that stops asking.
const GROUPS: { risk: PermissionRow["risk"]; title: string; note: string }[] = [
  { risk: "low", title: "common.low_risk", note: "safety.ask_group_note" },
  { risk: "high", title: "common.high_risk", note: "safety.allow_all_group_note" },
];

export function Policy({ port, status, onChanged, onBoundary }: Props) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState("");
  const [refused, setRefused] = useState("");
  // 「全部放行（打破沙箱）」asks first: it is the one choice that takes the
  // sandbox down with it, and that is not visible afterwards.
  // 问的那句话浮在菜单旁边：横插在选项中间会把列表撑变形。而它得知道贴着
  // 哪一行，所以这里记的是那一行的按钮本身。
  const [confirmAt, setConfirmAt] = useState<HTMLElement | null>(null);
  // 沙箱档位是这台机器的全局设置，而档位只在运行时组装时读进去。运行中保存
  // 会被写下却不被应用 —— 这个记号就是那份凭据，界面随时说得出自己站在
  // 哪一步，而不只是一句说过就算的话。
  const [pending, setPending] = useState(() => pendingRebuild());
  // The sandbox tier is what tells the two permissive rows apart: both set the
  // same approval mode, and only one of them opens the jail.
  const [jailed, setJailed] = useState(true);
  const wrap = useRef<HTMLDivElement>(null);
  // 浮层挂在 body 上，不在菜单的 DOM 里：菜单收起时它得跟着走，
  // 点击它也不该被当成「点了外面」。
  const pop = useRef<HTMLDivElement | null>(null);
  // 问的那句话关掉之后，焦点回到问它的那一行。
  const anchor = useRef<HTMLElement | null>(null);
  // 两层，先关里层：确认那句话在时按 Esc 关的是它，菜单还在；再按一次
  // 才关菜单。
  const dismiss = () => {
    if (confirmAt) {
      setConfirmAt(null);
      anchor.current?.focus();
      return;
    }
    setOpen(false);
  };
  useDismiss(open, wrap, dismiss, pop);
  // 菜单收起时那句确认也该收起来：它问的是菜单里的那一档，菜单不在了，
  // 问的就没有对象了。
  useEffect(() => {
    if (!open) setConfirmAt(null);
  }, [open]);
  // Which of the two permissive rows is the one in force is a fact about the
  // machine, not about this window, so it is asked of the machine. Only the
  // permissive posture needs the answer, so only it pays for the question.
  const apv = status?.toolApprovalMode ?? "ask";
  useEffect(() => {
    if (apv !== "yolo") return;
    let live = true;
    void Promise.resolve()
      .then(() => port.sandbox?.())
      .then((box) => {
        // The tier that will actually run is the one in force, not the one
        // written in the file.
        if (!live || !box) return;
        setJailed((box.effectiveBash || box.bash || "off") !== "off");
        // The global tier is no longer off: whatever was left waiting for a
        // rebuild has nothing left to wait for.
        if (box.bash !== "off" && pendingRebuild()) {
          clearPending();
          setPending(false);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [apv, open, port]);

  if (!status) return null;

  // The row in force is the one that matches the mode, and — where two rows
  // share a mode — the one that matches the sandbox it leaves behind.
  const inForce = (row: PermissionRow) =>
    row.mode !== apv ? false : row.mode !== "yolo" ? true : row.breaksSandbox === !jailed;
  // The name on the button is the mode's own name, not the row's: a session
  // still carrying a retired mode has to say which one it is, even though
  // nothing in the menu can be picked to restore it.
  const label = approvalName(apv);
  const apply = (row: PermissionRow, at?: HTMLElement) => {
    if (asking) return;
    if (row.breaksSandbox) {
      // 记下问它的那一行，浮层贴着它出现。
      anchor.current = at ?? null;
      setConfirmAt(at ?? null);
      return;
    }
    // 选了别的档位，那句「打破沙箱」的确认就该收起来：它问的是这一档，
    // 而这一档已经不是要选的那一档了。
    setConfirmAt(null);
    setAsking(row.name);
    setRefused("");
    applyChoice(port, row)
      .then(onChanged)
      .catch((e: unknown) => setRefused(reason(e)))
      .finally(() => {
        setAsking("");
        // 保存可能被拒（运行中不被应用）：那个记号就变了，状态行得跟着变。
        setPending(pendingRebuild());
      });
  };
  const allowAll = () => {
    const row = PERMISSION_ROWS.find((r) => r.breaksSandbox);
    if (!row) return;
    setConfirmAt(null);
    setAsking(row.name);
    setRefused("");
    applyChoice(port, row)
      .then(onChanged)
      .catch((e: unknown) => setRefused(reason(e)))
      .finally(() => {
        setAsking("");
        // 保存可能被拒（运行中不被应用）：那个记号就变了，状态行得跟着变。
        setPending(pendingRebuild());
      });
  };
  // 「立即生效」：停掉手头的工作，再保存一次同样的设置。保存这一步会重建
  // 运行时，重建才会重新读沙箱档位 —— 只停任务，边界还是旧的。
  const applyNow = () => {
    if (asking) return;
    setAsking("safety.allow_all_apply_now");
    setRefused("");
    void applyNowNow(port)
      .then(() => {
        setPending(false);
        onChanged();
      })
      .catch((e: unknown) => setRefused(reason(e)))
      .finally(() => setAsking(""));
  };

  return (
    <div
      className="picker policy"
      ref={wrap}
      data-quiet={apv === "ask" ? "" : undefined}
    >
      <button
        className="mode plain"
        data-action="chrome.policy"
        data-risk={apv === "yolo" ? "" : undefined}
        aria-expanded={open}
        aria-label={`${t("safety.execution_permissions")}：${label}`}
        title={`${t("safety.execution_permissions")}：${label}`}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="ic" aria-hidden="true">
          {apv === "yolo"
            ? <i className="polwarn"><StudioIcon name="warning" /></i>
            : <StudioIcon name="shield" />}
        </span>
        <span className={apv === "yolo" ? "lb polrisk" : "lb"} data-display={label}>{label}</span>
        <StudioIcon name="down" className="studio-control-chevron" />
      </button>
      <div className="menu modemenu polmenu composer-menu" role="group" aria-label={t("safety.execution_permissions")} hidden={!open}>
        <div className="studio-policy-head"><b>{t("safety.execution_permissions")}</b><small>{t("common.current_task")}</small></div>
        <div className="studio-policy-primary">
          {GROUPS.map((group) => (
            <section className="studio-policy-group" key={group.risk} data-risk={group.risk}>
              <div className="studio-policy-group-head"><b>{t(group.title)}</b><p>{t(group.note)}</p></div>
              {PERMISSION_ROWS.filter((row) => row.risk === group.risk).map((row) => (
                <button
                  key={row.name}
                  className={`studio-permission-option${row.breaksSandbox ? " studio-permission-yolo" : ""}`}
                  data-action="tool-approval.mode"
                  data-value={row.mode}
                  data-on={inForce(row) ? "" : undefined}
                  data-pending={asking === row.name ? "" : undefined}
                  aria-pressed={inForce(row)}
                  aria-label={t(row.name)}
                  aria-describedby={`${row.name}-note`}
                  disabled={!!asking}
                  onClick={(e) => apply(row, e.currentTarget)}
                >
                  <span><b>{t(row.name)}</b><small id={`${row.name}-note`}>{t(row.note)}</small></span>
                  {inForce(row) && <StudioIcon name="check" className="studio-permission-check" />}
                </button>
              ))}
              {/* 档位已经写进配置、这个对话却还在按旧边界跑时，这句话常驻在
                  那一档下面：说过一次的话，读者看不到自己站在哪一步。 */}
              {group.risk === "high" && pending && (
                <div className="studio-policy-state">
                  <span>{t("safety.allow_all_pending_state")}</span>
                  <button
                    type="button"
                    className="studio-policy-state-go"
                    data-action="safety.allow-all-apply-now"
                    disabled={!!asking}
                    onClick={applyNow}
                  >
                    {t("safety.allow_all_apply_now")}
                  </button>
                </div>
              )}
            </section>
          ))}
          {refused && <div className="note bad studio-policy-error" role="alert">{refused}</div>}
        </div>
        <div className="studio-policy-note">{t("safety.approvals_decide_when_to_ask")}</div>
        <button className="studio-policy-boundary" data-action="settings.section" data-value="tools:sandbox" onClick={onBoundary} disabled={!onBoundary}>
          <span><b>{t("safety.sandbox_and_runtime_boundary")}</b><small>{t("safety.view_current_isolation_and_network")}</small></span>
          <span aria-hidden="true"><StudioIcon name="chevron" /></span>
        </button>
      </div>
      {confirmAt && (
        <AllowAllConfirm
          anchor={confirmAt}
          layer={pop}
          onGo={allowAll}
          onCancel={() => {
            setConfirmAt(null);
            anchor.current?.focus();
          }}
        />
      )}
    </div>
  );
}
