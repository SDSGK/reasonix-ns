import { useEffect, useState } from "react";
import { t } from "../i18n";
import "../styles/context-window-field.css";
import { CONTEXT_UNITS, toTokens, tokenPreview, type ContextUnit } from "./contextUnits";

/** A token window typed in byte / KB / MB. The parent keeps the token count;
 *  the unit is display-only and never crosses the port. A reader who types 1
 *  and picks MB sees 1,048,576 tokens on the right and stores that integer. */
export function ContextWindowField({ value, onChange, label, placeholder, action = "context-window", dataValue }: {
  value: string;
  onChange: (tokens: string) => void;
  label: string;
  placeholder?: string;
  action?: string;
  dataValue?: string;
}) {
  // The field is a token input first: byte is the default so typing a plain
  // number behaves exactly as it always did. A reader opts into KB/MB by
  // choosing it; nothing auto-multiplies their typing behind their back.
  const [unit, setUnit] = useState<ContextUnit>("byte");
  const [typed, setTyped] = useState(String(Number(value) || 0) === "0" && !value ? "" : String(Number(value) || 0));

  // Follow the parent when it replaces the value wholesale (loading a saved
  // connection), but never fight the reader mid-typing.
  useEffect(() => {
    if (toTokens(typed, unit) === (Number(value) || 0)) return;
    setTyped(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const changeTyped = (raw: string) => {
    const digits = raw.replace(/\D/g, "");
    setTyped(digits);
    onChange(String(toTokens(digits, unit)));
  };
  const changeUnit = (next: ContextUnit) => {
    setUnit(next);
    onChange(String(toTokens(typed, next)));
  };

  return (
    <span className="unit-field context-window-field">
      <input aria-label={label} data-action={action} data-value={dataValue} inputMode="numeric"
        value={typed} placeholder={placeholder} onChange={(e) => changeTyped(e.target.value)} />
      <select aria-label={t("common.context_window_unit")} data-action={`${action}-unit`}
        value={unit} onChange={(e) => changeUnit(e.target.value as ContextUnit)}>
        {CONTEXT_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
      </select>
      <i aria-live="polite" data-action={`${action}-tokens`}>{tokenPreview(typed, unit)} {t("common.tokens_short")}</i>
    </span>
  );
}
