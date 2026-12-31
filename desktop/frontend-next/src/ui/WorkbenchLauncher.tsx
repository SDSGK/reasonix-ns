import { t } from "../i18n";
import { StudioIcon } from "./StudioIcon";

export function WorkbenchLauncher({ changes, focus = false, onFiles, onBrowser, onTerminal, onWiki, onQuickCommands, onAttachments, recent = [], onOpenFile }: {
  changes: number; focus?: boolean; onFiles: () => void; onBrowser: () => void;
  onTerminal?: () => void; onWiki?: () => void; onQuickCommands?: () => void; onAttachments?: () => void; recent?: string[]; onOpenFile?: (path: string) => void;
}) {
  return (
    <div className="workbench-launcher" role="group" aria-label={t("common.start")}>
      <p className="workbench-launcher-title">{t("workbench.open_in_the_workbench")}</p>
      <button autoFocus={focus} aria-label={t("workbench.explorer")} data-action="workbench.launch-files" onClick={onFiles}>
        <StudioIcon name="folder" />
        <span><b>{t("workbench.explorer")}{changes > 0 && <small>{changes}</small>}</b><i>{t("workbench.changes_history_and_files")}</i></span>
      </button>
      <button aria-label={t("workbench.browser")} data-action="workbench.launch-browser" onClick={onBrowser}>
        <StudioIcon name="globe" />
        <span><b>{t("workbench.browser")}</b><i>{t("workbench.view_web_pages_beside_the")}</i></span>
      </button>
      {onTerminal && (
        <button aria-label={t("terminal.name")} data-action="workbench.launch-terminal" onClick={onTerminal}>
          <StudioIcon name="terminal" />
          <span><b>{t("terminal.name")}</b><i>{t("terminal.launch_hint")}</i></span>
        </button>
      )}
      {onWiki && (
        <button aria-label={t("workbench.project_wiki")} data-action="workbench.launch-wiki" onClick={onWiki}>
          <StudioIcon name="book" />
          <span><b>{t("workbench.project_wiki")}</b><i>{t("workbench.view_or_generate_project_wiki")}</i></span>
        </button>
      )}
      {onQuickCommands && (
        <button aria-label={t("workbench.quick_commands")} data-action="workbench.launch-quick-commands" onClick={onQuickCommands}>
          <StudioIcon name="bolt" />
          <span><b>{t("workbench.quick_commands")}</b><i>{t("workbench.quick_commands_hint")}</i></span>
        </button>
      )}
      {onAttachments && (
        <button aria-label={t("workbench.paste_files")} data-action="workbench.launch-attachments" onClick={onAttachments}>
          <StudioIcon name="image" />
          <span><b>{t("workbench.paste_files")}</b><i>{t("workbench.paste_files_hint")}</i></span>
        </button>
      )}
      {recent.length > 0 && onOpenFile && (
        <div className="workbench-launcher-recent" role="group" aria-label={t("workbench.recently_opened")}>
          <p>{t("workbench.recently_opened")}</p>
          {recent.map((path) => (
            <button key={path} data-action="workbench.launch-recent" data-target={path} title={path} onClick={() => onOpenFile(path)}>
              <StudioIcon name="file" />
              <span>{path.slice(path.lastIndexOf("/") + 1)}</span>
              <i>{path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : ""}</i>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
