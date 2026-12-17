import { StudioIcon, type StudioIconName } from "./StudioIcon";
import { providerMark } from "./modelmenu";
import { hasVendorMark, VendorMark } from "./vendormarks";
import { isProjectIcon } from "./projectIcon";

/** A provider's glyph: a chosen vendor icon, a chosen workspace icon, or a
 *  plain server mark. Both sets are reusable so a hand-written source can wear
 *  the same mark as a preset or a project. */
export function ServiceMark({ mark, id, size = 20 }: { mark?: string; id: string; size?: number }) {
  if (hasVendorMark(mark)) return <VendorMark slug={mark!} size={size} />;
  if (isProjectIcon(mark)) return <StudioIcon name={mark as StudioIconName} style={{ width: size, height: size }} />;
  const { tone } = providerMark(id);
  return <i className="mi-mono" data-tone={tone} style={{ "--tone": `var(--cat-${tone + 1})`, width: size, height: size } as React.CSSProperties} aria-hidden="true"><StudioIcon name="server" /></i>;
}
