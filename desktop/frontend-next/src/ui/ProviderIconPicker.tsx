import { useState } from "react";
import "../styles/providericon.css";
import { t } from "../i18n";
import { StudioIcon, type StudioIconName } from "./StudioIcon";
import { MARKS, vendorName, VendorMark } from "./vendormarks";
import { PROJECT_ICONS } from "./projectIcon";
import { ServiceMark } from "./ServiceMark";

/** Choose the glyph a custom provider wears in the model picker. Both sets are
 *  existing artwork — a vendor mark or a workspace project icon — so a
 *  hand-written source can reuse what a preset or a project already has. */
export function ProviderIconPicker({ id, value, onChange }: {
  id: string;
  value: string;
  onChange: (mark: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="pi-picker">
      <button type="button" className="pi-current" data-action="provider.draft" data-value="mark-toggle"
        aria-expanded={open} aria-label={t("models.choose_icon")} onClick={() => setOpen(!open)}>
        <ServiceMark mark={value} id={id} size={18} />
        <span>{value ? (MARKS[value] ? vendorName(value) : value) : t("common.default")}</span>
        <StudioIcon name="chevron" />
      </button>
      {open && (
        <div className="pi-choices" role="group" aria-label={t("models.choose_icon")}>
          <button type="button" role="menuitemradio" aria-checked={value === ""} data-action="provider.draft" data-value="mark:"
            onClick={() => { onChange(""); setOpen(false); }}>
            <StudioIcon name="server" /><span>{t("common.default")}</span>
          </button>
          <div className="pi-label">{t("models.vendor_icons")}</div>
          <div className="pi-grid">
            {Object.keys(MARKS).map((slug) => (
              <button key={slug} type="button" role="menuitemradio" aria-checked={value === slug} aria-label={vendorName(slug)} title={vendorName(slug)}
                data-action="provider.draft" data-value={`mark:${slug}`} onClick={() => { onChange(slug); setOpen(false); }}>
                <VendorMark slug={slug} size={20} />
              </button>
            ))}
          </div>
          <div className="pi-label">{t("models.workspace_icons")}</div>
          <div className="pi-grid">
            {PROJECT_ICONS.map((name) => (
              <button key={name} type="button" role="menuitemradio" aria-checked={value === name} aria-label={name} title={name}
                data-action="provider.draft" data-value={`mark:${name}`} onClick={() => { onChange(name); setOpen(false); }}>
                <StudioIcon name={name as StudioIconName} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
