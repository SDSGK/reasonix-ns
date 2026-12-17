import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import "../styles/context-window-field.css";
import { StudioIcon } from "./StudioIcon";
import { CONTEXT_UNITS, toTokens, tokenPreview, tokensToDisplay, type ContextUnit } from "./contextUnits";

/** A token count typed in a friendly unit. The input holds only the number;
 *  the unit is a button opening a small choice, and the resulting token count
 *  is read-only text outside the box — nothing inside looks editable when it
 *  is really computed. The port always receives the token count. */
export function ContextWindowField({
  value, onChange, label, placeholder, action = "context-window", dataValue, defaultUnit = "byte",
}: {
  value: string;
  onChange: (tokens: string) => void;
  label: string;
  placeholder?: string;
  action?: string;
  dataValue?: string;
  defaultUnit?: ContextUnit;
}) {
  // An empty field starts in the friendly default unit (MB / KB). A field
  // that already holds tokens keeps byte, so a saved 32000 reads as 32000 and
  // not as an ugly 0.03 MB — the default is for typing, not for rewriting
  // what the person already saved.
  const initialUnit: ContextUnit = value ? "byte" : defaultUnit;
  const [unit, setUnit] = useState<ContextUnit>(initialUnit);
  const [typed, setTyped] = useState(() => tokensToDisplay(value, initialUnit));
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);

  // Follow a wholesale replacement from the parent (loading a saved
  // connection) but never fight the reader mid-typing.
  useEffect(() => {
    const shown = tokensToDisplay(value, unit);
    if (toTokens(shown, unit) === (Number(value) || 0)) return;
    setTyped(shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const changeTyped = (raw: string) => {
    const digits = raw.replace(/\D/g, "");
    setTyped(digits);
    onChange(String(toTokens(digits, unit)));
  };
  const chooseUnit = (next: ContextUnit) => {
    setUnit(next);
    setOpen(false);
    // Switching unit keeps the same token count and rewrites the number in
    // the new unit — 131072 tokens read as 128 KB, not as 131072 KB.
    const shown = tokensToDisplay(value, next);
    setTyped(shown);
    onChange(String(toTokens(shown, next)));
  };

  return (
    <span className="cwf" ref={wrap}>
      <span className="cwf-entry">
        <input aria-label={label} data-action={action} data-value={dataValue} inputMode="numeric"
          value={typed} placeholder={placeholder} onChange={(e) => changeTyped(e.target.value)} />
        <button type="button" className="cwf-unit" aria-label={t("common.context_window_unit")}
          aria-expanded={open} data-action={`${action}-unit`} onClick={() => setOpen(!open)}>
          {unit}<StudioIcon name="down" className="cwf-caret" />
        </button>
        {open && (
          <span className="cwf-menu" role="menu" aria-label={t("common.context_window_unit")}>
            {CONTEXT_UNITS.map((u) => (
              <button key={u} type="button" role="menuitemradio" aria-checked={u === unit}
                data-action={`${action}-unit-option`} data-value={u} onClick={() => chooseUnit(u)}>
                {u}
              </button>
            ))}
          </span>
        )}
      </span>
      <span className="cwf-result" aria-live="polite" data-action={`${action}-tokens`}>
        = {tokenPreview(typed, unit)} {t("common.tokens_short")}
      </span>
    </span>
  );
}
