import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { StudioIcon } from "./StudioIcon";
import { useModalFocus } from "./useModalFocus";
import { PROJECT_COLORS, PROJECT_ICONS, type ProjectColorId } from "./projectIcon";
import type { StudioIconName } from "./StudioIcon";

interface Props {
  busy: boolean;
  /** The folders the person picked, the first one being the workspace itself. */
  sources: string[];
  icon: StudioIconName;
  color: ProjectColorId;
  /** The name the workspace will carry, read from the folder it was born in. */
  name: string;
  onPickFolder: () => void;
  onAddSource: (path: string) => void;
  onRemoveSource: (path: string) => void;
  onIcon: (icon: StudioIconName) => void;
  onColor: (color: ProjectColorId) => void;
  onSubmit: () => void;
  onClose: () => void;
}

/** The way a project comes into being: which folders it spans, what it is
 *  called, and the mark it wears in the sidebar.
 *
 *  The name is the folder's own, because the kernel names a workspace after
 *  the folder it was born in; showing it here says so rather than offering a
 *  field that would not be kept. */
export function AddWorkspaceDialog({
  busy,
  sources,
  icon,
  color,
  name,
  onPickFolder,
  onAddSource,
  onRemoveSource,
  onIcon,
  onColor,
  onSubmit,
  onClose,
}: Props) {
  const sheet = useRef<HTMLDivElement>(null);
  useModalFocus(sheet);
  const [draft, setDraft] = useState("");
  const [marks, setMarks] = useState(false);

  useEffect(() => {
    setMarks(true);
  }, []);

  const primary = sources[0] ?? "";

  return createPortal(
    <div ref={sheet} className="pickveil" role="dialog" aria-modal="true" aria-labelledby="addws-d">
      <div className="pickcard addws">
        <h2 id="addws-d">{t("session.add_a_workspace")}</h2>

        <div className="sublb">{t("session.addws_sources")}</div>
        <ul className="addws-sources">
          {sources.map((dir, i) => (
            <li key={dir}>
              <StudioIcon name="folder" />
              <span className="addws-path" title={dir}>{dir}</span>
              <span className="addws-role">{i === 0 ? t("session.addws_main") : t("session.addws_extra")}</span>
              {i > 0 && (
                <button type="button" data-action="workspace.add-source-remove" data-target={dir}
                  aria-label={t("common.remove")} onClick={() => onRemoveSource(dir)}>
                  <StudioIcon name="close" />
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="pickpath">
          <button type="button" className="pickup" data-action="workspace.add-source" disabled={busy} onClick={onPickFolder}>
            <StudioIcon name="folder" />{t("session.addws_choose_folder")}
          </button>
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

        <div className="sublb">{t("session.addws_mark")}</div>
        <div className="addws-name">
          <StudioIcon name={icon} />
          <span title={name}>{name}</span>
        </div>
        <button type="button" className="addws-marks" data-action="workspace.add-mark" aria-expanded={marks}
          onClick={() => setMarks((v) => !v)}>
          {t("settings.appearance")}
        </button>
        {marks && (
          <>
            <div className="project-icon-grid" role="group" aria-label={t("settings.appearance")}>
              {PROJECT_ICONS.map((name) => (
                <button key={name} type="button" role="menuitemradio" aria-checked={icon === name}
                  data-action="workspace.add-icon" data-value={name} title={name} onClick={() => onIcon(name)}>
                  <StudioIcon name={name} />
                </button>
              ))}
            </div>
            <div className="project-color-grid" role="group" aria-label={t("settings.appearance")}>
              {PROJECT_COLORS.map((c) => (
                <button key={c.id} type="button" role="menuitemradio" aria-checked={color === c.id}
                  data-action="workspace.add-color" data-value={c.id} title={c.name}
                  style={c.css ? { background: c.css } : undefined} onClick={() => onColor(c.id)}>
                  <span className="sr-only">{c.name}</span>
                </button>
              ))}
            </div>
          </>
        )}

        <div className="pickact">
          <button type="button" data-action="workspace.add-cancel" disabled={busy} onClick={onClose}>{t("common.cancel")}</button>
          <button type="button" className="pickgo" data-action="workspace.add" disabled={busy || !primary}
            onClick={onSubmit}>
            {t("common.add")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
