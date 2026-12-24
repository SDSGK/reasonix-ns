import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { StudioIcon } from "./StudioIcon";
import { useModalFocus } from "./useModalFocus";
import { PROJECT_COLORS, PROJECT_ICONS, projectColorCss, type ProjectColorId } from "./projectIcon";
import type { StudioIconName } from "./StudioIcon";

interface Props {
  /** "file" is the VSCode-like new-file form; the default adds a workspace. */
  mode?: "workspace" | "file" | "edit";
  /** Where a new file lands: the current project (and folder) in the rail. */
  targetLabel?: string;
  busy: boolean;
  /** The folders the person picked, the first one being the workspace itself. */
  sources: string[];
  icon: StudioIconName;
  color: ProjectColorId;
  /** The folder-derived name, used as the placeholder when no alias is typed. */
  name: string;
  /** The display name the person typed; empty means "use the folder name". */
  nameDraft: string;
  onName: (name: string) => void;
  /** False on a kernel with no native picker (e.g. the browser). Folders are
   *  then typed into the field below; every other control stays available. */
  canPickFolder?: boolean;
  onPickFolder: () => void;
  onAddSource: (path: string) => void;
  onRemoveSource: (path: string) => void;
  /** Re-pick the folder at this index to correct a wrong selection. */
  onEditSource?: (index: number) => void;
  onIcon: (icon: StudioIconName) => void;
  onColor: (color: ProjectColorId) => void;
  onSubmit: () => void;
  onClose: () => void;
}

/** The way a project comes into being: which folders it spans, what it is
 *  called, and the mark it wears in the sidebar.
 *
 *  The kernel names a workspace after the folder it was born in and has no
 *  rename endpoint, so the name typed here is kept as a display alias (see
 *  projectAlias.ts) — the folder, root and session ownership stay untouched.
 *  Left empty, the folder's own name is used as the placeholder and default. */
function fileFormat(name: string) {
  const ext = name.trim().toLowerCase().split(".").pop() ?? "";
  if (["md", "markdown", "mdx"].includes(ext)) return "session.file_format_markdown";
  if (ext === "go") return "session.file_format_go";
  return "session.file_format_plain";
}

export function AddWorkspaceDialog({
  mode = "workspace",
  targetLabel = "",
  busy,
  sources,
  icon,
  color,
  name,
  nameDraft,
  onName,
  canPickFolder = true,
  onPickFolder,
  onAddSource,
  onRemoveSource,
  onEditSource,
  onIcon,
  onColor,
  onSubmit,
  onClose,
}: Props) {
  const sheet = useRef<HTMLDivElement>(null);
  useModalFocus(sheet);
  const [draft, setDraft] = useState("");

  // The chosen colour is shown on the name's own glyph too, so the preview
  // matches the mark the project will wear in the sidebar.
  const previewColor = projectColorCss(color);
  const primary = sources[0] ?? "";

  // The file form is a name, not a folder picker: whatever suffix is typed is
  // the format, and anything unknown is treated as text.
  if (mode === "file") return createPortal(
    <div ref={sheet} className="pickveil" role="dialog" aria-modal="true" aria-labelledby="addfile-d">
      <div className="pickcard addws addws-file">
        <h2 id="addfile-d">{t("session.add_a_file")}</h2>
        <div className="sublb">{t("session.target_project")}{targetLabel ? ` · ${targetLabel}` : ""}</div>
        <div className="addws-name">
          <StudioIcon name="file" />
          <input autoFocus spellCheck={false} dir="ltr" value={nameDraft}
            placeholder="notes.md" aria-label={t("session.file_name")}
            data-action-change="workspace.add-name" data-action-keydown="workspace.add-name"
            onChange={(ev) => onName(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key !== "Enter" || ev.nativeEvent.isComposing) return;
              ev.preventDefault();
              if (nameDraft.trim()) onSubmit();
            }} />
        </div>
        <p className="picknote">{t("session.file_format_hint", { format: t(fileFormat(nameDraft)) })}</p>
        <p className="picknote">{t("session.new_file_draft_note")}</p>
        <div className="pickact">
          <button type="button" data-action="workspace.add-cancel" onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className="pickgo" data-action="workspace.add" disabled={busy || !nameDraft.trim()} onClick={onSubmit}>{t("session.create_file")}</button>
        </div>
      </div>
    </div>,
    document.body,
  );

  return createPortal(
    <div ref={sheet} className="pickveil" role="dialog" aria-modal="true" aria-labelledby="addws-d">
      <div className="pickcard addws">
        <h2 id="addws-d">{t(mode === "edit" ? "session.edit_project_info" : "session.add_a_workspace")}</h2>

        <div className="sublb">{t("session.addws_sources")}</div>
        <ul className="addws-sources">
          {sources.map((dir, i) => (
            <li key={dir}>
              <StudioIcon name="folder" />
              <span className="addws-path" title={dir}>{dir}</span>
              <span className="addws-role">{i === 0 ? t("session.addws_main") : t("session.addws_extra")}</span>
              <button type="button" data-action="workspace.add-source-edit" data-target={String(i)}
                aria-label={t("session.addws_edit_folder")} title={t("session.addws_edit_folder")}
                disabled={busy || !canPickFolder} onClick={() => onEditSource?.(i)}>
                <StudioIcon name="folder" />
              </button>
              {i > 0 && (
                <button type="button" data-action="workspace.add-source-remove" data-target={dir}
                  aria-label={t("common.remove")} onClick={() => onRemoveSource(dir)}>
                  <StudioIcon name="close" />
                </button>
              )}
            </li>
          ))}
        </ul>
        {!canPickFolder && <p className="picknote addws-typed-hint">{t("session.the_folder_picker_cannot_open")}</p>}
        <div className="pickpath">
          {canPickFolder && (
            <button type="button" className="pickup" data-action="workspace.add-source" disabled={busy} onClick={onPickFolder}>
              <StudioIcon name="folder" />{t("session.addws_choose_folder")}
            </button>
          )}
          <input
            value={draft}
            spellCheck={false}
            dir="ltr"
            placeholder="/srv/project"
            aria-label={t("session.workspace_path")}
            data-action-change="workspace.add-source"
            data-action-keydown="workspace.add-source"
            onChange={(ev) => setDraft(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key !== "Enter" || ev.nativeEvent.isComposing) return;
              ev.preventDefault();
              const path = draft.trim();
              if (!path) return;
              onAddSource(path);
              setDraft("");
            }}
          />
          <button type="button" className="pickgo" data-action="workspace.add-source" disabled={busy || !draft.trim()}
            onClick={() => {
              const path = draft.trim();
              if (!path) return;
              onAddSource(path);
              setDraft("");
            }}>
            {t("common.add")}
          </button>
        </div>

        <div className="sublb">{t("session.addws_name")}</div>
        <div className="addws-name">
          <StudioIcon name={icon} style={previewColor ? { color: previewColor } : undefined} />
          <input
            value={nameDraft}
            spellCheck={false}
            placeholder={name}
            aria-label={t("session.addws_name")}
            data-action-change="workspace.add-name"
            data-action-keydown="workspace.add-name"
            onChange={(ev) => onName(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key !== "Enter" || ev.nativeEvent.isComposing) return;
              ev.preventDefault();
              if (primary) onSubmit();
            }}
          />
        </div>
        <div className="sublb">{t("session.addws_mark")}</div>
        <div className="project-icon-grid" role="group" aria-label={t("session.addws_mark")}>
          {PROJECT_ICONS.map((name) => (
            <button key={name} type="button" role="menuitemradio" aria-checked={icon === name}
              data-action="workspace.add-icon" data-value={name} title={name} onClick={() => onIcon(name)}>
              <StudioIcon name={name} />
            </button>
          ))}
        </div>
        <div className="project-color-grid" role="group" aria-label={t("session.addws_mark")}>
          {PROJECT_COLORS.map((c) => (
            <button key={c.id} type="button" role="menuitemradio" aria-checked={color === c.id}
              data-action="workspace.add-color" data-value={c.id} title={c.name}
              style={c.css ? { background: c.css } : undefined} onClick={() => onColor(c.id)}>
              <span className="sr-only">{c.name}</span>
            </button>
          ))}
        </div>

        <div className="pickact">
          <button type="button" data-action="workspace.add-cancel" disabled={busy} onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className="pickgo" data-action="workspace.add" disabled={busy || !primary}
            onClick={onSubmit}>
            {t(mode === "edit" ? "common.save" : "common.add")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
