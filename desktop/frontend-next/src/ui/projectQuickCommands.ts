// Project-level quick commands: an ordered list of shell instructions the
// person can replay in any session of the same project. Like the project alias,
// this is this machine's preference keyed by workspace root — the kernel knows
// neither the list nor the alias, and no command is ever sent to the model.
//
// A command is a name plus ordered steps. Each step is one typed instruction;
// an optional port makes the step "done" once that port answers, with a
// timeout fallback so a long-running command (a dev server) still advances.

import { useSyncExternalStore } from "react";

export interface QuickCommandStep {
  id: string;
  command: string;
  waitPort?: number;      // port that signals success; absent = advance after typing
  timeoutMs: number;      // fallback budget for the port wait
  onTimeout: "next" | "stop";
}

export interface QuickCommand {
  id: string;
  name: string;
  steps: QuickCommandStep[];
  terminalId?: string;    // empty = open the default terminal when run
}

export interface QuickCommandStore {
  all(): Record<string, QuickCommand[]>;
  of(root: string): QuickCommand[];
  save(root: string, list: QuickCommand[]): void;
  /** Replaces the whole table from a server sync (model edits); local cache follows. */
  replaceAll(table: Record<string, unknown>): void;
  subscribe(listener: () => void): () => void;
}

const KEY = "rx-project-quick-commands";
const EMPTY: QuickCommand[] = [];

/** Keys are workspace roots, the same identity the tree uses, so a command
 * follows the folder across sessions rather than a window's position. */
class LocalQuickCommandStore implements QuickCommandStore {
  private raw: string | null = null;
  private table: Record<string, QuickCommand[]> = {};
  private listeners = new Set<() => void>();

  private load(): Record<string, QuickCommand[]> {
    let raw: string | null = null;
    try { raw = localStorage.getItem(KEY); } catch { raw = null; }
    if (raw === this.raw) return this.table;
    this.raw = raw;
    const table: Record<string, QuickCommand[]> = {};
    try {
      const parsed: unknown = JSON.parse(raw ?? "{}");
      if (parsed && typeof parsed === "object") {
        for (const [root, value] of Object.entries(parsed as Record<string, unknown>)) {
          if (Array.isArray(value)) table[root] = value.filter(isQuickCommand);
        }
      }
    } catch {
      // A file that cannot be read holds no commands.
    }
    this.table = table;
    return table;
  }

  all() { return this.load(); }

  of(root: string) { return this.load()[root] ?? EMPTY; }

  save(root: string, list: QuickCommand[]) {
    const next = { ...this.load(), [root]: list };
    this.table = next;
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
      this.raw = localStorage.getItem(KEY);
    } catch {
      this.raw = JSON.stringify(next);
    }
    this.listeners.forEach((listener) => listener());
  }

  replaceAll(input: Record<string, unknown>) {
    const next: Record<string, QuickCommand[]> = {};
    for (const [root, value] of Object.entries(input ?? {})) {
      if (Array.isArray(value)) next[root] = value.filter(isQuickCommand);
    }
    this.table = next;
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
      this.raw = localStorage.getItem(KEY);
    } catch {
      this.raw = JSON.stringify(next);
    }
    this.listeners.forEach((listener) => listener());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
}

function isQuickCommand(value: unknown): value is QuickCommand {
  if (!value || typeof value !== "object") return false;
  const c = value as Partial<QuickCommand>;
  return typeof c.id === "string" && typeof c.name === "string" && Array.isArray(c.steps);
}

export const quickCommands: QuickCommandStore = new LocalQuickCommandStore();

/** Every command for a root, and a repaint whenever the store changes. */
export function useQuickCommands(root: string): QuickCommand[] {
  return useSyncExternalStore(
    quickCommands.subscribe,
    () => quickCommands.of(root),
    () => quickCommands.of(root),
  );
}

let nextId = 0;
export function newQuickCommandId(): string {
  nextId += 1;
  return `qc-${Date.now().toString(36)}-${nextId}`;
}
