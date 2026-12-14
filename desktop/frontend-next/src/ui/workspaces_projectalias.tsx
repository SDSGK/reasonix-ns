// The panel that renames how a project appears in the sidebar. The alias
// lives in projectAlias.ts (this machine's preference); the folder name the
// kernel derives is left alone, so paths and sessions never move.

import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { StudioIcon } from "./StudioIcon";
import { resetProjectAlias, setProjectAlias } from "./projectAlias";

interface Props {
  /** The project this alias belongs to. */
  root: string;
  /** The folder-derived name, shown as the placeholder and used to restore. */
  folderName: string;
  /** The alias in force, if any. */
  alias: string | undefined;
}

export function ProjectAliasPanel({ root, folderName, alias }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(alias ?? "");
  const input = useRef<HTMLInputElement>(null);

  // Re-seed from the store each time the panel opens for this project.
  useEffect(() => {
    if (open) {
      setDraft(alias ?? "");
      input.current?.focus();
      input.current?.select();
    }
    // The alias is deliberately read on open, not tracked: typing here must
    // not be overwritten by a store change from another row.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, root]);

  const commit = () => {
    const name = draft.trim();
    if (name && name !== folderName) setProjectAlias(root, name);
    else resetProjectAlias(root);
    setOpen(false);
  };

  return (
    <div className="session-pop-group">
      <button role="menuitem" data-action="workspace.rename" aria-expanded={open}
        onClick={() => setOpen((v) => !v)}>
        <StudioIcon name="edit" /><span>{t("session.project_rename")}</span>
      </button>
      {open && (
        <div className="project-alias-panel">
          <input
            ref={input}
            value={draft}
            placeholder={folderName}
            aria-label={t("session.project_rename")}
            data-action-change="workspace.rename-input"
            onChange={(ev) => setDraft(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.nativeEvent.isComposing) return;
              if (ev.key === "Enter") { ev.preventDefault(); commit(); }
              else if (ev.key === "Escape") { ev.preventDefault(); setOpen(false); }
            }}
          />
          <div className="project-alias-actions">
            <button role="menuitem" data-action="workspace.rename-save" onClick={commit}>{t("common.save")}</button>
            <button role="menuitem" data-action="workspace.rename-reset"
              disabled={!alias}
              onClick={() => { resetProjectAlias(root); setDraft(""); setOpen(false); }}>
              {t("common.default")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
