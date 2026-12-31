import { useState } from "react";

type Setter<T> = (value: T | ((prev: T) => T)) => void;

/** The pasted-files surface's open flag and opener, kept out of the panel's
 *  budget. One surface per project root, opened from the launcher beside the
 *  quick commands, that can be tabbed away and come back. */
export function useWorkbenchAttachments({ supersede, setLauncher, setShowFiles, setDismissed, setSelected }: {
  supersede: () => void;
  setLauncher: Setter<boolean>;
  setShowFiles: Setter<boolean>;
  setDismissed: Setter<Set<string>>;
  setSelected: Setter<string>;
}) {
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [attachmentsRoot, setAttachmentsRoot] = useState("");
  // The store belongs to the project it was opened from, not to whatever
  // workspace the current session happens to be in.
  const openAttachments = (root: string) => {
    const key = `attachments:${root}`;
    setAttachmentsRoot(root);
    supersede(); setLauncher(false); setShowFiles(false); setAttachmentsOpen(true);
    setDismissed((v) => (v.has(key) ? new Set([...v].filter((k) => k !== key)) : v));
    setSelected(key);
  };
  return { attachmentsOpen, openAttachments, attachmentsRoot };
}
