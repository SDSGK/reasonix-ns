// A terminal command block in a reply can be run in this window's workbench.
// CodeBlock lives deep in the transcript and cannot reach the terminal hook in
// WorkbenchPanel, so the request travels through this tiny external store —
// the same shape wikiGenerate / treewake use. Two subscribers act on it: the
// pane switches the view to the workbench, and the workbench opens a terminal
// and sends the commands in order.

export interface RunRequest {
  /** The code to feed the terminal, verbatim (comments and blank lines left
   *  for the shell to skip). */
  code: string;
  /** "powershell" for a PowerShell fence, "" for a POSIX shell (where the
   *  person's own default terminal is used). */
  shell: string;
  /** Short label for the risk prompt and the terminal tab context. */
  label: string;
  nonce: number;
}

let request: RunRequest | null = null;
const listeners = new Set<() => void>();

/** Ask the window to run a command block. The nonce makes two runs of the same
 *  block distinct. */
export function requestRun(code: string, shell: string, label: string): void {
  request = { code, shell, label, nonce: (request?.nonce ?? 0) + 1 };
  listeners.forEach((l) => l());
}

/** Snapshot for useSyncExternalStore. Stable between requests. */
export function runRequest(): RunRequest | null {
  return request;
}

/** Subscribe to run requests. Returns the disposer. */
export function watchRun(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Fence languages that are actual command lines the terminal can run. Other
 *  languages (python, js, json ...) never get a run button. PowerShell is kept
 *  distinct because its syntax cannot run in a POSIX shell; every POSIX fence
 *  (bash/sh/zsh/...) uses the person's own default terminal, which is known to
 *  exist on this machine. */
const POSIX_LANGS = new Set(["bash", "sh", "shell", "zsh", "console", "terminal"]);
const POWERSHELL_LANGS = new Set(["powershell", "pwsh", "ps1"]);

/** Whether a fence language is a command line that gets a run button. */
export function isShellLang(lang: string): boolean {
  const l = lang.trim().toLowerCase();
  return POSIX_LANGS.has(l) || POWERSHELL_LANGS.has(l);
}

/** The shell kind for a fence: "powershell" for PowerShell, "" for a POSIX
 *  shell (meaning the person's default). "" for a non-command language — callers
 *  gate on isShellLang first. */
export function shellOf(lang: string): string {
  const l = lang.trim().toLowerCase();
  if (POWERSHELL_LANGS.has(l)) return "powershell";
  if (POSIX_LANGS.has(l)) return "";
  return "";
}

/** Split a command block into the lines a shell will actually act on, used for
 *  the risk prompt's preview and count. Blank lines and whole-line comments are
 *  dropped; everything else is left exactly as written (including continuations). */
export function commandLines(code: string): string[] {
  return code.replace(/\n+$/, "").split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "" && !/^\s*(#|\/\/)/.test(line));
}
