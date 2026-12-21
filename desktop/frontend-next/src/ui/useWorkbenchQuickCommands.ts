import { useState } from "react";

type Setter<T> = (value: T | ((prev: T) => T)) => void;

/** The quick-commands surface's open flag and opener, kept out of the panel's
 *  budget. It mirrors the project wiki: one surface per project root, opened
 *  from the launcher, that can be tabbed away and come back. */
export function useWorkbenchQuickCommands({ supersede, setLauncher, setShowFiles, setDismissed, setSelected }: {
  supersede: () => void;
  setLauncher: Setter<boolean>;
  setShowFiles: Setter<boolean>;
  setDismissed: Setter<Set<string>>;
  setSelected: Setter<string>;
}) {
  const [quickCommandsOpen, setQuickCommandsOpen] = useState(false);
  const [quickCommandsRoot, setQuickCommandsRoot] = useState("");
  // The commands belong to the project they were opened from, not to whatever
  // workspace the current session happens to be in. Keep their own root so a
  // workbench opened without a session can still show a project's commands.
  const openQuickCommands = (root: string) => {
    const key = `quickCommands:${root}`;
    setQuickCommandsRoot(root);
    supersede(); setLauncher(false); setShowFiles(false); setQuickCommandsOpen(true);
    setDismissed((v) => (v.has(key) ? new Set([...v].filter((k) => k !== key)) : v));
    setSelected(key);
  };
  return { quickCommandsOpen, openQuickCommands, quickCommandsRoot };
}
