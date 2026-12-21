import { t } from "../../i18n";
import { useEffect, useRef } from "react"
import "./device-confirm.css"

// A phone reaching the console through DeviceShare must confirm a lifecycle
// action before the kernel performs it (the kernel enforces confirm:true too).
// The window does not see this dialog. This component is self-contained: E
// wires it into the phone view only.

export interface ConfirmAction {
  projectId: string
  projectName: string
  action: "start" | "stop" | "restart"
}

export interface DeviceConfirmProps {
  /** The pending action, or null when no confirmation is open. */
  pending: ConfirmAction | null
  onConfirm: (action: ConfirmAction) => void
  onCancel: () => void
  /** Shown so the user knows the action is recorded in the desktop's audit log. */
  audited?: boolean
}

const ACTION_LABELS: Record<ConfirmAction["action"], string> = {
  start: "启动",
  stop: "停止",
  restart: "重启",
}

export function DeviceConfirm({ pending, onConfirm, onCancel, audited = true }: DeviceConfirmProps) {
  const confirmRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (pending) confirmRef.current?.focus()
  }, [pending])

  useEffect(() => {
    if (!pending) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [pending, onCancel])

  if (!pending) return null

  return (
    <div className="studio-galaxy-confirm-backdrop" role="presentation" onClick={onCancel}>
      <div
        className="studio-galaxy-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="galaxy-confirm-title"
        aria-describedby="galaxy-confirm-desc"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="galaxy-confirm-title" className="studio-galaxy-confirm-title">{t("确认远程")}{ACTION_LABELS[pending.action]}？
        </h3>
        <p id="galaxy-confirm-desc" className="studio-galaxy-confirm-desc">{t("将")}{pending.action === "stop" ? t("停止") : pending.action === "restart" ? t("重启") : t("启动")}「
          {pending.projectName || pending.projectId}{t("」。此操作会立即在这台电脑上运行。")}</p>
        {audited ? (
          <p className="studio-galaxy-confirm-audit">{t("此操作会被记录到桌面端的审计日志。")}</p>
        ) : null}
        <div className="studio-galaxy-confirm-actions">
          <button type="button" className="studio-galaxy-btn" onClick={onCancel}>
            {t("取消")}
          </button>
          <button
            ref={confirmRef}
            type="button"
            className="studio-galaxy-btn studio-galaxy-btn-primary"
            onClick={() => onConfirm(pending)}
          >{t("确认")}{ACTION_LABELS[pending.action]}
          </button>
        </div>
      </div>
    </div>
  )
}

export default DeviceConfirm
