import type { Dispatch, SetStateAction } from "react";
import { t } from "../i18n";
import { reason } from "../i18n/kernel";
import type { AgentPort, KeptText } from "../port/port";
import { attachmentNameFromPath, isAttachmentRefName } from "./attachment_refs";
import { StudioIcon } from "./StudioIcon";
import { TooltipButton } from "./TooltipButton";

// A long paste held beside the box. saved is set once a person has had the host
// keep the text as a file; what the message carries from then on is its pointer.
export type PasteChip = {
  k: "paste";
  id: string;
  body: string;
  lines: number;
  name?: string;
  saved?: KeptText;
  saving?: boolean;
  error?: string;
};

type Held = { id: string; k: string };

// Saving is a choice made per paste; nothing is moved on its own. A failure
// leaves the text in the chip, so the paste can still be sent as it is.
export function keepPasteAsFile<T extends Held>(port: AgentPort, chip: PasteChip, set: Dispatch<SetStateAction<T[]>>, onSaved?: (name: string) => void) {
  const change = (patch: Partial<PasteChip>) => set((all) => all.map((x) => (x.id === chip.id && x.k === "paste" ? ({ ...x, ...patch } as T) : x)));
  change({ saving: true, error: "" });
  port.keepText(chip.body).then(
    (saved) => {
      change({ saving: false, saved });
      const name = attachmentNameFromPath(saved.path);
      if (onSaved && isAttachmentRefName(name)) onSaved(name);
    },
    (e: unknown) => change({ saving: false, error: reason(e) }),
  );
}

// The save action sits with the card's other two actions as an icon. Its label
// stays in the DOM (visually hidden) so assistive tech and the existing
// accessible-name / find-by-text contracts keep working.
export function PasteKeep({ chip, onKeep }: { chip: PasteChip; onKeep: (chip: PasteChip) => void }) {
  if (chip.saved) {
    const label = t("composer.saved_as_a_file_the");
    return (
      <TooltipButton
        className="shotact shotact-saved"
        data-action="paste.saved"
        title={label}
        aria-label={label}
        disabled
      >
        <StudioIcon name="check" />
        <span className="sr-only" title={chip.saved.path}>{label}</span>
      </TooltipButton>
    );
  }
  const label = chip.saving ? t("common.saving_2") : t("composer.save_as_file");
  return (
    <>
      <TooltipButton
        className="shotact"
        data-action="paste.save"
        title={label}
        aria-label={t("composer.save_as_file")}
        disabled={chip.saving}
        onClick={() => onKeep(chip)}
      >
        <StudioIcon name={chip.saving ? "loading" : "fileCode"} />
        <span className="sr-only">{label}</span>
      </TooltipButton>
      {chip.error && <span className="shotwhy" role="alert" title={chip.error}>{chip.error}</span>}
    </>
  );
}
