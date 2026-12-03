import { useEffect } from "react";
import { reason } from "../i18n/kernel";
import type { FileMode } from "./WorkbenchFileBar";

// The preview of a file the browser can draw: opening it, and keeping it in
// step with the file as it changes.
//
// A preview that cannot be opened is not an error the reader has to see: the
// workbench falls back to the file itself.
export function useWorkbenchPreview({
  mode, setMode, previewable, shown, launcher, previewTab, revision, fileFailed, missing, failed, filePath, openPreview, syncPreview, setFailed, tabs,
}: {
  mode: FileMode;
  setMode: (mode: FileMode) => void;
  previewable: boolean;
  shown: boolean;
  launcher: boolean;
  previewTab: unknown;
  revision: string | undefined;
  fileFailed: string;
  missing: boolean;
  failed: string;
  filePath: string;
  openPreview: (path: string, revision: string) => Promise<void>;
  syncPreview: (path: string, revision: string) => void;
  setFailed: (message: string) => void;
  tabs: unknown[];
}): void {
  useEffect(() => {
    if (mode !== "preview" || !previewable || !shown || launcher || previewTab || (!revision && !fileFailed && !failed)) return;
    if (missing) {
      setMode("file");
      return;
    }
    openPreview(filePath, revision!).catch((e) => {
      setFailed(reason(e));
      setMode("file");
    });
  }, [mode, previewable, shown, launcher, previewTab, revision, fileFailed, missing, failed, filePath, openPreview, setMode, setFailed, tabs]);
  useEffect(() => {
    if (mode === "preview" && revision) syncPreview(filePath, revision);
  }, [mode, filePath, revision, syncPreview]);
}
