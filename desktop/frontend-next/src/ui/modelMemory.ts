// The model the last conversation in this browser ran on.
//
// It lives here rather than in the kernel's config because it answers a
// different question: default_model says what a session starts on when nobody
// says otherwise, and this says what this person last used. A new window
// reads it and starts there instead of asking again.
//
// The reading is kept per project. A folder remembers the model its own last
// turn ran on; a folder with no reading of its own falls back to the one the
// machine keeps for every project, so a project opened for the first time
// starts on what the last window used.
//
// localStorage is where the other per-machine readings live (rx-provider-order,
// rx-model-filter, rx-composer-hint), and a private window that refuses it
// simply starts on its own — the same answer it gives for every other
// preference.

const LAST_MODEL_KEY = "rx-last-model";

/** The key the machine-wide reading is stored under. */
export const MODEL_MEMORY_KEY = LAST_MODEL_KEY;

/** Where a remembered model came from: the project's own reading, or the
 *  machine-wide one a project without a reading of its own falls back to. */
export type ModelMemoryScope = "project" | "global";

/** A remembered model and the reading it came from. */
export interface RememberedModel {
  ref: string;
  scope: ModelMemoryScope;
}

/** The key one project's reading is stored under. */
export function modelMemoryKey(scope: string): string {
  return scope ? `${LAST_MODEL_KEY}:${scope}` : LAST_MODEL_KEY;
}

/** The project a conversation belongs to, as the key it is filed under. Two
 *  spellings of one folder are one project. */
export function projectScope(root: string | undefined | null): string {
  const path = (root ?? "").trim();
  if (!path) return "";
  return path.length > 1 ? path.replace(/[/\\]+$/, "") : path;
}

/** The model to carry into a new window, or null when there is none. */
export function readRememberedModel(scope = ""): RememberedModel | null {
  try {
    const own = scope ? (localStorage.getItem(modelMemoryKey(scope)) ?? "").trim() : "";
    if (own) return { ref: own, scope: "project" };
    const anywhere = (localStorage.getItem(LAST_MODEL_KEY) ?? "").trim();
    return anywhere ? { ref: anywhere, scope: "global" } : null;
  } catch {
    // Storage is off or full: the window keeps the model it was given.
    return null;
  }
}

/** Remembers the model a turn ran on, for this project and for the machine. */
export function rememberModel(scope: string, ref: string): void {
  const value = ref.trim();
  if (!value) return;
  try {
    if (scope) localStorage.setItem(modelMemoryKey(scope), value);
    localStorage.setItem(LAST_MODEL_KEY, value);
  } catch {
    // A private window keeps the model for this session only.
  }
}
