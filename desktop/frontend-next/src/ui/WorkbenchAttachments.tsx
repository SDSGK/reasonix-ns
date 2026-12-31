import { useCallback, useEffect, useState } from "react";
import { t } from "../i18n";
import { bytes } from "../i18n/format";
import { reason } from "../i18n/kernel";
import type { AgentPort } from "../port/port";
import type { AttachmentFile } from "../port/attachment";
import { StudioIcon } from "./StudioIcon";
import "../styles/attachments-library.css";

// The workspace's paste store: every image and text the composer saved under
// .reasonix/attachments. A small manager surface beside quick commands so a
// pasted file can be found without walking the file tree to a hidden folder.
export function WorkbenchAttachments({ root, port }: { root: string; port: AgentPort }) {
  const [files, setFiles] = useState<AttachmentFile[] | null>(null);
  const [selected, setSelected] = useState<AttachmentFile | null>(null);
  const [preview, setPreview] = useState<{ path: string; text: string } | null>(null);
  const [reading, setReading] = useState("");
  const [failed, setFailed] = useState("");

  const refresh = useCallback(() => port.attachmentFiles(root || undefined).then((list) => {
    setFiles(list);
    setSelected((current) => (current && list.some((f) => f.path === current.path) ? current : null));
  }).catch((e) => { setFiles([]); setFailed(reason(e)); }), [port, root]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 10000);
    return () => window.clearInterval(id);
  }, [refresh]);

  // Selecting a text attachment reads it through the same workspace reader the
  // file tab uses; pictures are served by the image endpoint directly.
  useEffect(() => {
    setPreview(null);
    setFailed("");
    if (!selected || selected.image) return;
    let live = true;
    setReading(selected.path);
    port.workspaceFile(selected.path, root || undefined).then(
      (file) => { if (live) { setPreview({ path: selected.path, text: file.content }); setReading(""); } },
      (e) => { if (live) { setFailed(reason(e)); setReading(""); } },
    );
    return () => { live = false; };
  }, [selected, port, root]);

  return (
    <div className="attachments-library" data-surface="attachments-library">
      <div className="attachments-library-head">
        <div>
          <b>{t("workbench.paste_files")}</b>
          <small>{t("workbench.paste_files_hint")}</small>
        </div>
        <code>.reasonix/attachments</code>
      </div>

      {failed && <p className="attachments-library-error" role="alert">{failed}</p>}

      {files !== null && files.length === 0 && !failed && (
        <p className="attachments-library-empty" role="status">{t("workbench.paste_files_empty")}</p>
      )}

      {files !== null && files.length > 0 && (
        <ul className="attachments-library-list" aria-label={t("workbench.paste_files_list")}>
          {files.map((file) => (
            <li key={file.path}>
              <button type="button" className="attachments-library-row" data-action="workbench.attachments.open"
                data-target={file.path} aria-pressed={selected?.path === file.path} title={file.path}
                onClick={() => setSelected(file)}>
                <StudioIcon name={file.image ? "image" : "file"} className="attachments-library-icon" data-kind={file.image ? "image" : undefined} />
                <span className="attachments-library-name">{file.name}</span>
                <small>{bytes(file.size)}</small>
                <small>{new Date(file.mtime * 1000).toLocaleString()}</small>
              </button>
            </li>
          ))}
        </ul>
      )}

      {selected && (
        <section className="attachments-library-preview" aria-label={t("workbench.paste_files_preview", { name: selected.name })}>
          <header>
            <b title={selected.path}>{selected.name}</b>
            <button type="button" data-action="workbench.attachments.close-preview" aria-label={t("common.close")}
              title={t("common.close")} onClick={() => setSelected(null)}>
              <StudioIcon name="close" />
            </button>
          </header>
          {selected.image ? (
            <img src={port.workspaceImageURL(selected.path, root || undefined)} alt={selected.name} />
          ) : reading === selected.path ? (
            <p className="attachments-library-empty">{t("workbench.paste_files_reading")}</p>
          ) : preview?.path === selected.path ? (
            <pre>{preview.text}</pre>
          ) : null}
        </section>
      )}
    </div>
  );
}
