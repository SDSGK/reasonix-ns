import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { useDismiss } from "./dismiss";
import { StudioIcon } from "./StudioIcon";
import "../styles/fileop-prompt.css";

// The small name box for create/rename sits by the pointer instead of in a
// centered modal: the person already clicked there, so asking there keeps the
// action and its answer in one place. One box at a time, like the clipboard.
export interface NameAsk {
  title: string;
  initial: string;
  x: number;
  y: number;
  submit: (value: string) => void;
}
let ask: NameAsk | null = null;
const listeners = new Set<() => void>();
const publish = () => listeners.forEach((fn) => fn());
const subscribe = (fn: () => void) => { listeners.add(fn); return () => void listeners.delete(fn); };
const snapshot = () => ask;

/** Ask for a file name at the pointer. submit is called only with a non-empty
 *  value; dismissing saves nothing. */
export function askName(next: Omit<NameAsk, "submit"> & { submit: (value: string) => void }) {
  // A keyboard-driven action may carry no pointer; fall back to the window
  // centre rather than stranding the box in the top-left corner.
  const placed = next.x === 0 && next.y === 0
    ? { x: (typeof window === "undefined" ? 1024 : window.innerWidth) / 2 - 120, y: (typeof window === "undefined" ? 768 : window.innerHeight) / 3 }
    : { x: next.x, y: next.y };
  ask = { ...next, ...placed };
  publish();
}
export function closeNameAsk() { ask = null; publish(); }
/** Test-only: two hosts can share a document across suites. */
export function resetNameAsk() { ask = null; publish(); }

export function FileOpPromptHost() {
  const current = useSyncExternalStore(subscribe, snapshot, () => null);
  if (!current) return null;
  return <FileOpPrompt key={`${current.x}:${current.y}:${current.title}`} ask={current} />;
}

function FileOpPrompt({ ask }: { ask: NameAsk }) {
  const [value, setValue] = useState(ask.initial);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const close = useCallback(() => closeNameAsk(), []);
  useDismiss(true, box, close);

  useEffect(() => {
    // Focus and select so a rename can be typed over immediately; a create
    // starts empty so select() is harmless.
    input.current?.focus();
    input.current?.select();
  }, []);

  const save = () => {
    const next = value.trim();
    if (!next) { close(); return; }
    const submit = ask.submit;
    close();
    submit(next);
  };

  // Clamp to the viewport so a menu opened near an edge still shows the box.
  const width = 240;
  const height = 44;
  const left = Math.max(8, Math.min(ask.x, (typeof window === "undefined" ? 1024 : window.innerWidth) - width - 8));
  const top = Math.max(8, Math.min(ask.y, (typeof window === "undefined" ? 768 : window.innerHeight) - height - 8));

  return createPortal(
    <div className="fileop-prompt" ref={box} role="dialog" aria-label={ask.title}
      data-action-keydown="fileop.name" style={{ left, top }}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); save(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
      }}>
      <input ref={input} className="fileop-prompt-input" data-action="fileop.name"
        aria-label={ask.title} placeholder={ask.title} value={value} spellCheck={false} dir="ltr"
        onChange={(e) => setValue(e.target.value)} />
      <button type="button" className="fileop-prompt-go" data-action="fileop.name.save"
        aria-label={t("common.save")} title={t("common.save")} disabled={!value.trim()} onClick={save}>
        <StudioIcon name="check" />
      </button>
    </div>,
    document.body,
  );
}
