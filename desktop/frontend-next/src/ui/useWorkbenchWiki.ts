import { useState } from "react";
import type { HubPort } from "../port/hub";

/** The calls a wiki page needs beyond the open-with menu. Optional so a hub
 *  that cannot reach one still draws the rest of the workbench. */
export type WikiHub = Pick<HubPort, "openWith" | "openWithTargets"> & Partial<Pick<HubPort,
  "workspaceWiki" | "generateWorkspaceWiki" | "saveWorkspaceWikiSummary" | "runtimes" | "portFor">>;

type Setter<T> = (value: T | ((prev: T) => T)) => void;

/** The wiki surface's open flag and opener, kept out of the panel's budget. */
export function useWorkbenchWiki({ supersede, setLauncher, setShowFiles, setDismissed, setSelected }: {
  supersede: () => void;
  setLauncher: Setter<boolean>;
  setShowFiles: Setter<boolean>;
  setDismissed: Setter<Set<string>>;
  setSelected: Setter<string>;
}) {
  const [wikiOpen, setWikiOpen] = useState(false);
  const [wikiRoot, setWikiRoot] = useState("");
  // The wiki belongs to the project the reader opened it from, not to whatever
  // workspace the current session happens to be in. Keep its own root so a
  // workbench opened without a session can still show a project's wiki.
  const openWiki = (root: string) => {
    const key = `wiki:${root}`;
    setWikiRoot(root);
    supersede(); setLauncher(false); setShowFiles(false); setWikiOpen(true);
    setDismissed((v) => (v.has(key) ? new Set([...v].filter((k) => k !== key)) : v));
    setSelected(key);
  };
  return { wikiOpen, openWiki, wikiRoot };
}
