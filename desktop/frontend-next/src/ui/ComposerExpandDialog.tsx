// 两级弹窗共用的壳：遮罩 + Escape 栈 + 焦点归位。
// 展开框编辑的是 Composer 的同一份 text（受控），主输入框和 chip 都留在原位；
// 所以这里只叠一层，不做任何搬移。嵌套的段落编辑窗再叠一层，由 useEscape
// 的栈保证一次 Escape 只关最里面那个。
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { useEscape } from "./dismiss";
import { StudioIcon } from "./StudioIcon";
import { heldDisplayBody, splitHeld, type HeldSegment } from "./composerChips";

function focusable(panel: HTMLElement | null): HTMLElement[] {
  if (!panel) return [];
  return [...panel.querySelectorAll<HTMLElement>('button:not([disabled]), textarea:not([readonly]), [href], [tabindex]:not([tabindex="-1"])')];
}

function trapTab(panel: HTMLElement | null, e: KeyboardEvent) {
  if (e.key !== "Tab") return;
  const items = focusable(panel);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function useLayer(open: boolean, onClose: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  useEscape(open, onClose);
  useEffect(() => {
    if (!open) return;
    restore.current = document.activeElement as HTMLElement | null;
    return () => {
      const at = restore.current;
      // 关掉一层就回到打开它的控件；控件已经被移除时不必强行找替代焦点。
      if (at?.isConnected) at.focus();
    };
  }, [open]);
  return panel;
}

export function ComposerExpandDialog({
  open,
  value,
  onChange,
  onClose,
  children,
}: {
  open: boolean;
  value: string;
  onChange: (next: string, at: number) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const panel = useLayer(open, onClose);
  const area = useRef<HTMLTextAreaElement>(null);
  const title = useId();
  useEffect(() => {
    if (open) queueMicrotask(() => area.current?.focus());
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="composer-expand-backdrop" data-action="layer.dismiss" onMouseDown={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}>
      <div className="composer-expand-panel" role="dialog" aria-modal="true" aria-labelledby={title} ref={panel} onKeyDown={(e) => trapTab(panel.current, e)}>
        <div className="composer-expand-head">
          <b id={title}>{t("composer.expand_editor")}</b>
          <button type="button" className="composer-expand-close" data-action="layer.dismiss" aria-label={t("common.close")} onClick={onClose}>
            <StudioIcon name="close" />
          </button>
        </div>
        <textarea
          className="composer-expand-textarea"
          data-action-keydown="composer.expand"
          ref={area}
          value={value}
          aria-label={t("composer.task_input")}
          onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
          onKeyDown={(e) => {
            // Esc 由 useEscape 在最外层独占，这里不重复处理，否则两层会一起关。
            if (e.key === "Escape") e.stopPropagation();
          }}
        />
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** 只读的原文窗。粘贴/引入的内容发出后收成下划线锚点，点开才占屏幕。 */
export function HeldTextDialog({ open, title, body, onClose }: { open: boolean; title: string; body: string; onClose: () => void }) {
  const panel = useLayer(open, onClose);
  const close = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (open) queueMicrotask(() => close.current?.focus());
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="composer-expand-backdrop composer-held-backdrop" data-action="layer.dismiss" onMouseDown={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}>
      <div className="composer-held-panel" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panel} onKeyDown={(e) => trapTab(panel.current, e)}>
        <div className="composer-expand-head">
          <b id={titleId}>{title}</b>
          <button type="button" className="composer-expand-close" data-action="layer.dismiss" aria-label={t("common.close")} ref={close} onClick={onClose}>
            <StudioIcon name="close" />
          </button>
        </div>
        <pre className="composer-held-body">{body}</pre>
      </div>
    </div>,
    document.body,
  );
}

/** 用户消息正文：普通文字照旧显示，标记的段落收成下划线锚点。 */
export function HeldTextBody({ text }: { text: string }) {
  const parts = useMemo(() => splitHeld(text), [text]);
  // Ordinary messages have no held segment. Render the raw string so the text
  // stays a direct child of `.txt` — callers (and the transcript's own
  // selection/copy paths) rely on that node being the message text, unchanged.
  const hasHeld = parts.some((part) => typeof part !== "string");
  const [open, setOpen] = useState<number | null>(null);
  const current = open === null ? null : parts[open];
  const held = current && typeof current !== "string" ? current as HeldSegment : null;
  const title = held?.kind === "quote" ? t("composer.held_quote_title") : t("composer.held_paste_title");
  if (!hasHeld) return <>{text}</>;
  return <>
    {parts.map((part, i) => typeof part === "string"
      ? <span className="composer-held-plain" key={i}>{part}</span>
      : <button
          type="button"
          className="composer-held-anchor"
          data-action="composer.held.open"
          data-kind={part.kind}
          key={`${part.id}-${i}`}
          onClick={() => setOpen(i)}
        >
          {t(part.kind === "quote" ? "composer.held_quote_anchor" : "composer.held_paste_anchor", { n: part.lines })}
        </button>,
    )}
    <HeldTextDialog open={!!held} title={title} body={held ? heldDisplayBody(held) : ""} onClose={() => setOpen(null)} />
  </>;
}

/** 段落编辑窗：保存时写回对应的 shot，取消时原样保留。 */
export function HeldEditDialog({ open, kind, body, onChange, onSave, onClose }: {
  open: boolean;
  kind: "paste" | "quote";
  body: string;
  onChange: (next: string) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const panel = useLayer(open, onClose);
  const area = useRef<HTMLTextAreaElement>(null);
  const title = useId();
  useEffect(() => {
    if (open) queueMicrotask(() => area.current?.focus());
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="composer-expand-backdrop composer-edit-backdrop" data-action="layer.dismiss" onMouseDown={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}>
      <div className="composer-edit-panel" role="dialog" aria-modal="true" aria-labelledby={title} ref={panel} onKeyDown={(e) => trapTab(panel.current, e)}>
        <div className="composer-expand-head">
          <b id={title}>{t(kind === "quote" ? "composer.edit_quoted_text" : "composer.edit_held_paste")}</b>
          <button type="button" className="composer-expand-close" data-action="layer.dismiss" aria-label={t("common.close")} onClick={onClose}>
            <StudioIcon name="close" />
          </button>
        </div>
        <textarea
          className="composer-edit-textarea"
          ref={area}
          value={body}
          aria-label={t(kind === "quote" ? "composer.edit_quoted_text" : "composer.edit_held_paste")}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.stopPropagation();
          }}
        />
        <div className="composer-edit-ft">
          <button type="button" className="btn" data-action="composer.held.save" onClick={onSave}>{t("common.save")}</button>
          <button type="button" className="dismiss" data-action="composer.held.cancel" onClick={onClose}>{t("common.cancel")}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
