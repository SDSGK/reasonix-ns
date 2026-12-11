// A project's display alias: the name the person gives it in the sidebar,
// distinct from the folder name the kernel derives. The kernel's project list
// holds paths and order and nothing else, so — like the project's mark in
// projectIcon.ts — this is a preference of this machine, not a kernel fact.
//
// Everything goes through the store below, so the day the kernel grows a name
// field, only this implementation changes; the readers keep asking the same
// question. An alias never touches the root, the session归属 or what the
// model sees: it is display-only.

import { useSyncExternalStore } from "react";

export interface ProjectAliasStore {
  /** Every alias, by workspace root. */
  all(): Record<string, string>;
  read(root: string): string | undefined;
  /** Sets an alias, or clears it when the name is empty. */
  write(root: string, alias: string | undefined): void;
  subscribe(listener: () => void): () => void;
}

const KEY = "rx-project-aliases";

/** Keys are workspace roots, the same identity the tree uses, so an alias
 *  follows the folder rather than the row's position. */
class LocalProjectAliasStore implements ProjectAliasStore {
  private raw: string | null = null;
  private table: Record<string, string> = {};
  private listeners = new Set<() => void>();

  private load(): Record<string, string> {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(KEY);
    } catch {
      raw = null;
    }
    if (raw === this.raw) return this.table;
    this.raw = raw;
    const table: Record<string, string> = {};
    try {
      const parsed: unknown = JSON.parse(raw ?? "{}");
      if (parsed && typeof parsed === "object") {
        for (const [root, value] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof value === "string" && value.trim()) table[root] = value;
        }
      }
    } catch {
      // A file that cannot be read holds no aliases.
    }
    this.table = table;
    return table;
  }

  private save(table: Record<string, string>) {
    this.table = table;
    try {
      localStorage.setItem(KEY, JSON.stringify(table));
      this.raw = localStorage.getItem(KEY);
    } catch {
      this.raw = JSON.stringify(table);
    }
    this.listeners.forEach((listener) => listener());
  }

  all() {
    return this.load();
  }

  read(root: string) {
    return this.load()[root];
  }

  write(root: string, alias: string | undefined) {
    const name = alias?.trim();
    const next = { ...this.load() };
    if (name) next[root] = name;
    else delete next[root];
    this.save(next);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

export const projectAliases: ProjectAliasStore = new LocalProjectAliasStore();

/** Every alias, and a repaint whenever one changes. */
export function useProjectAliases(): Record<string, string> {
  return useSyncExternalStore(projectAliases.subscribe, () => projectAliases.all(), () => projectAliases.all());
}

/** Sets a project's display alias. */
export function setProjectAlias(root: string, alias: string): void {
  projectAliases.write(root, alias);
}

/** Puts a project back to the name its folder gives it. */
export function resetProjectAlias(root: string): void {
  projectAliases.write(root, undefined);
}
