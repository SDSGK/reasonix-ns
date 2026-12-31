import { useCallback, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { reason } from "../i18n/kernel";
import type { AgentPort } from "../port/port";
import { attachmentRefPath, isImageAttachmentName } from "./attachment_refs";
import { useEscape } from "./dismiss";
import { ImageViewer } from "./ImagePreview";
import { StudioIcon } from "./StudioIcon";
import "../styles/attachment-refs.css";

export { attachmentNameFromPath, attachmentRefNamesInText, isAttachmentRefName, isImageAttachmentName } from "./attachment_refs";

// The attachment endpoints the preview needs. History rows and small test
// doubles may hand only part of this; missing methods surface as a read error.
export type AttachmentPreviewPort = Partial<Pick<AgentPort, "workspaceImageURL" | "workspaceFile" | "saveWorkspaceFile">>;

export interface AttachmentPreviewTarget {
  name: string;
  src?: string;
}

export function useAttachmentPreview(port: AttachmentPreviewPort | null | undefined) {
  const [target, setTarget] = useState<AttachmentPreviewTarget | null>(null);
  const open = useCallback((name: string, src?: string) => setTarget({ name, src }), []);
  const close = useCallback(() => setTarget(null), []);
  return {
    open,
    close,
    dialog: target
      ? isImageAttachmentName(target.name)
        ? <ImageViewer src={target.src || port?.workspaceImageURL?.(attachmentRefPath(target.name)) || ""} name={target.name} onClose={close} />
        : <AttachmentPreviewDialog target={target} port={port ?? {}} onClose={close} />
      : null,
  };
}

export function AttachmentPreviewDialog({ target, port, onClose }: {
  target: AttachmentPreviewTarget;
  port: AttachmentPreviewPort;
  onClose: () => void;
}) {
  const path = attachmentRefPath(target.name);
  const titleId = useId();
  const [text, setText] = useState("");
  const [revision, setRevision] = useState("");
  const [reading, setReading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState("");

  useEscape(true, onClose);

  useEffect(() => {
    let live = true;
    setReading(true);
    setSaved(false);
    setFailed("");
    const read = port.workspaceFile;
    if (!read) {
      setReading(false);
      setFailed(t("composer.attachment_unavailable"));
      return;
    }
    read.call(port, path).then(
      (file) => { if (live) { setText(file.content); setRevision(file.revision); setReading(false); } },
      (e: unknown) => { if (live) { setReading(false); setFailed(reason(e)); } },
    );
    return () => { live = false; };
  }, [path, port]);

  const save = () => {
    const write = port.saveWorkspaceFile;
    if (!write || saving) return;
    setSaving(true);
    setSaved(false);
    setFailed("");
    write.call(port, { path, content: text, revision }).then(
      (file) => { setRevision(file.revision); setSaving(false); setSaved(true); },
      (e: unknown) => { setSaving(false); setFailed(reason(e)); },
    );
  };

  return createPortal(
    <div className="attref-dialog-backdrop" data-action="layer.dismiss" onMouseDown={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}>
      <div className="attref-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} data-kind="text">
        <div className="attref-dialog-head">
          <b id={titleId}>{target.name}</b>
          <code>@//{target.name}/</code>
          <button type="button" className="attref-dialog-close" data-action="layer.dismiss" aria-label={t("common.close")} onClick={onClose}>
            <StudioIcon name="close" />
          </button>
        </div>
        <div className="attref-dialog-body">
          {failed && <p className="attref-dialog-error" role="alert">{failed}</p>}
          {reading ? (
            <p className="attref-dialog-note" role="status">{t("composer.attachment_reading")}</p>
          ) : (
            <textarea aria-label={t("composer.attachment_preview_edit")} data-action="composer.attachment.edit"
              value={text} readOnly={saving} onChange={(e) => { setText(e.target.value); setSaved(false); }} />
          )}
        </div>
        <div className="attref-dialog-foot">
          {saved && <span className="attref-dialog-note" role="status">{t("composer.attachment_saved")}</span>}
          <button type="button" data-action="composer.attachment.save" disabled={reading || saving || !port.saveWorkspaceFile} onClick={save}>
            {t("common.save")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
