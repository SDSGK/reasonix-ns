import { useEffect } from "react";
import type { ConsolePort } from "../port/console";
import { quickCommands } from "./projectQuickCommands";

/** Keeps the browser-local quick commands and the console store in step: push
 *  local edits so the model can read and manage them, and pull its edits back
 *  so the workbench panel shows commands created by quick_command_manage. A
 *  local push in flight wins over an older pull; sync failures stay silent. */
export function useQuickCommandSync(consolePort: ConsolePort): void {
  useEffect(() => {
    let pushing = 0;
    const clean = (table: Record<string, unknown>): Record<string, unknown> => {
      const next: Record<string, unknown> = {};
      for (const [root, value] of Object.entries(table ?? {})) if (Array.isArray(value)) next[root] = value;
      return next;
    };
    const push = () => {
      pushing += 1;
      void consolePort.syncQuickCommands(quickCommands.all() as unknown as Record<string, unknown>).catch(() => {}).finally(() => { pushing -= 1; });
    };
    const pull = () => {
      if (pushing > 0) return;
      const before = JSON.stringify(quickCommands.all());
      void consolePort.quickCommands().then((table) => {
        if (pushing > 0 || JSON.stringify(quickCommands.all()) !== before) return;
        const next = clean(table);
        if (JSON.stringify(next) === before) return;
        quickCommands.replaceAll(next);
      }).catch(() => {});
    };
    // On startup the server wins when it already holds a synced table, so edits
    // the model made survive a reload; an empty server is a first sync and takes
    // the browser-local commands instead of wiping them.
    const before = JSON.stringify(quickCommands.all());
    void consolePort.quickCommands().then((table) => {
      if (JSON.stringify(quickCommands.all()) !== before) return;
      const next = clean(table);
      if (Object.keys(next).length === 0) { push(); return; }
      if (JSON.stringify(next) !== before) quickCommands.replaceAll(next);
    }).catch(() => { push(); });
    const unsub = quickCommands.subscribe(push);
    const id = window.setInterval(pull, 3000);
    return () => { unsub(); window.clearInterval(id); };
  }, [consolePort]);
}
