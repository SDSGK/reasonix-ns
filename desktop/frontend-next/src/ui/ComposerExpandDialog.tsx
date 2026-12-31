// 两级弹窗共用的壳：遮罩 + Escape 栈 + 焦点归位。
// 展开框编辑的是 Composer 的同一份 text（受控），主输入框和 chip 都留在原位；
// 所以这里只叠一层，不做任何搬移。嵌套的段落编辑窗再叠一层，由 useEscape
// 的栈保证一次 Escape 只关最里面那个。
import { useEffect, useId, useMemo, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { useEscape } from "./dismiss";
import { StudioIcon } from "./StudioIcon";
import { heldDisplayBody, splitHeld, type HeldSegment } from "./composerChips";
import { useAttachmentPreview, type AttachmentPreviewPort } from "./AttachmentRefDialog";
import { attachmentRefLabel, splitAttachmentRefs } from "./attachment_refs";
import { ChipMirror } from "./ChipMirror";
import type { SkillChip } from "./skillchips";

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

const EXPAND_EDGE = 24;
const EXPAND_ICON_GUTTER = 28;
const EXPAND_PANEL_WIDTH = 860;

type ExpandPlacement = {
  viewportWidth: number;
  anchorLeft: number;
  anchorTop: number;
  corner: boolean;
};

/**
 * @description 读取输入区锚点并判定悬浮面板是否还能与图标并排。
 * @param anchor 输入区元素，缺省时退回视口边距。
 * @returns 锚点坐标与是否走左上角回退。
 */
function readExpandPlacement(anchor?: HTMLElement | null): ExpandPlacement {
  const viewportWidth = typeof window === "undefined" ? 1024 : window.innerWidth;
  const rect = anchor?.getBoundingClientRect();
  const anchorLeft = rect && Number.isFinite(rect.left) && rect.width > 0 ? rect.left : EXPAND_EDGE;
  const anchorTop = rect && Number.isFinite(rect.top) && rect.height > 0 ? rect.top : EXPAND_EDGE;
  const available = Math.max(0, viewportWidth - EXPAND_EDGE * 2);
  return { viewportWidth, anchorLeft, anchorTop, corner: available < EXPAND_PANEL_WIDTH + EXPAND_ICON_GUTTER };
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
  // 打开时拿到焦点的展开图标即锚点来源，调用方无需再传 ref。
  return { panel, restore };
}

type Drag = { x: number; y: number; dx: number; dy: number; left: number; top: number; right: number; bottom: number };

/** Head-only dragging for a dialog panel. The offset is written as two CSS
 *  variables the stylesheet adds to its centred position, so the drag never
 *  touches layout and the textarea keeps its own text selection. The panel is
 *  clamped to the viewport (with an edge margin) so it cannot be dragged away.
 *  A fresh open resets the offset: the dialog arrives centred every time. */
function usePanelDrag(panel: RefObject<HTMLDivElement | null>, open: boolean) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<Drag | null>(null);
  useEffect(() => { if (open) setOffset({ x: 0, y: 0 }); }, [open]);
  const style = { "--composer-expand-dx": `${offset.x}px`, "--composer-expand-dy": `${offset.y}px` } as CSSProperties;
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // The close button lives in the head too; a press on it is not a drag.
    if (!open || (e.target as HTMLElement).closest("button")) return;
    const r = panel.current?.getBoundingClientRect();
    if (!r) return;
    drag.current = { x: e.clientX, y: e.clientY, dx: offset.x, dy: offset.y, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const edge = EXPAND_EDGE;
    // New offset plus the panel's position under the old offset must stay on
    // screen; clamping the resulting edges keeps it there at any zoom.
    const dx = Math.min(d.dx + innerWidth - edge - d.right, Math.max(d.dx + edge - d.left, d.dx + e.clientX - d.x));
    const dy = Math.min(d.dy + innerHeight - edge - d.bottom, Math.max(d.dy + edge - d.top, d.dy + e.clientY - d.y));
    setOffset({ x: dx, y: dy });
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };
  return { style, head: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp } };
}

export function ComposerExpandDialog({
  open,
  value,
  onChange,
  onClose,
  chips = [],
  onRef,
  onPaste,
  children,
}: {
  open: boolean;
  value: string;
  onChange: (next: string, at: number) => void;
  onClose: () => void;
  /** Attachment placeholders already in the draft, drawn over the box the same
   *  way the main composer draws them. */
  chips?: SkillChip[];
  onRef?: (name: string) => void;
  onPaste?: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  children?: ReactNode;
}) {
  const { panel, restore } = useLayer(open, onClose);
  const drag = usePanelDrag(panel, open);
  const area = useRef<HTMLTextAreaElement>(null);
  const title = useId();
  const [placement, setPlacement] = useState<ExpandPlacement>(() => readExpandPlacement());
  useEffect(() => {
    if (!open) return;
    // 打开与每次尺寸变化时重新量锚点；结论不变就不触发多余渲染。
    const refresh = () => {
      const anchor = restore.current?.closest?.(".fmain") as HTMLElement | null;
      const next = readExpandPlacement(anchor);
      setPlacement((prev) =>
        prev.viewportWidth === next.viewportWidth && prev.anchorLeft === next.anchorLeft && prev.anchorTop === next.anchorTop ? prev : next,
      );
    };
    refresh();
    window.addEventListener("resize", refresh);
    return () => window.removeEventListener("resize", refresh);
  }, [open, restore]);
  useEffect(() => {
    if (open) queueMicrotask(() => area.current?.focus());
  }, [open]);
  if (!open) return null;
  const anchorStyle = {
    "--composer-expand-anchor-left": `${placement.anchorLeft}px`,
    "--composer-expand-anchor-top": `${placement.anchorTop}px`,
  } as CSSProperties;
  return createPortal(
    <div className="composer-expand-backdrop" data-action="layer.dismiss" style={anchorStyle} onMouseDown={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}>
      <button
        type="button"
        className="composer-expand-float-toggle"
        data-action="composer.expand"
        aria-label={t("composer.collapse_input")}
        onClick={onClose}
      >
        <StudioIcon name="collapseAll" />
      </button>
      <div
        className="composer-expand-panel"
        data-fallback={placement.corner ? "corner" : undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title}
        ref={panel}
        style={drag.style}
        onKeyDown={(e) => trapTab(panel.current, e)}
      >
        <div className="composer-expand-head" data-drag-handle="" {...drag.head}>
          <b id={title}>{t("composer.expand_editor")}</b>
          <button type="button" className="composer-expand-close" data-action="layer.dismiss" aria-label={t("common.close")} onClick={onClose}>
            <StudioIcon name="close" />
          </button>
        </div>
        <div className="composer-expand-field">
          <textarea
            className="composer-expand-textarea"
            data-action-keydown="composer.expand"
            data-action-paste="session.attach"
            ref={area}
            value={value}
            data-chips={chips.length > 0 ? "" : undefined}
            aria-label={t("composer.task_input")}
            onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              // Esc 由 useEscape 在最外层独占，这里不重复处理，否则两层会一起关。
              if (e.key === "Escape") e.stopPropagation();
            }}
          />
          <ChipMirror box={area} text={value} chips={chips} onRef={onRef} />
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** 只读的原文窗。粘贴/引入的内容发出后收成下划线锚点，点开才占屏幕。 */
export function HeldTextDialog({ open, title, body, onClose }: { open: boolean; title: string; body: string; onClose: () => void }) {
  const { panel } = useLayer(open, onClose);
  const drag = usePanelDrag(panel, open);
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
      <div className="composer-held-panel" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panel} style={drag.style} onKeyDown={(e) => trapTab(panel.current, e)}>
        <div className="composer-expand-head" data-drag-handle="" {...drag.head}>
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
export function HeldTextBody({ text, port }: { text: string; port?: AttachmentPreviewPort }) {
  const parts = useMemo(() => splitHeld(text), [text]);
  // Ordinary messages have no held segment. Render the raw string so the text
  // stays a direct child of `.txt` — callers (and the transcript's own
  // selection/copy paths) rely on that node being the message text, unchanged.
  const hasHeld = parts.some((part) => typeof part !== "string");
  const hasRef = parts.some((part) => typeof part === "string" && splitAttachmentRefs(part).some((chunk) => typeof chunk !== "string"));
  const [open, setOpen] = useState<number | null>(null);
  const refPreview = useAttachmentPreview(port);
  const current = open === null ? null : parts[open];
  const held = current && typeof current !== "string" ? current as HeldSegment : null;
  const title = held?.kind === "quote" ? t("composer.held_quote_title") : t("composer.held_paste_title");
  if (!hasHeld && !hasRef) return <>{text}</>;
  return <>
    {parts.map((part, i) => typeof part === "string"
      ? splitAttachmentRefs(part).map((chunk, j) => typeof chunk === "string"
          ? <span className="composer-held-plain" key={`${i}-${j}`}>{chunk}</span>
          : <button
              type="button"
              className="attref-chip"
              data-action="composer.attachment.open"
              data-target={chunk.name}
              title={chunk.token}
              key={`${i}-${j}`}
              onClick={() => refPreview.open(chunk.name)}
            >
              <StudioIcon name="file" className="attref-chip-icon" />{attachmentRefLabel(chunk.name)}
            </button>)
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
    {refPreview.dialog}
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
  const { panel } = useLayer(open, onClose);
  const drag = usePanelDrag(panel, open);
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
      <div className="composer-edit-panel" role="dialog" aria-modal="true" aria-labelledby={title} ref={panel} style={drag.style} onKeyDown={(e) => trapTab(panel.current, e)}>
        <div className="composer-expand-head" data-drag-handle="" {...drag.head}>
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
