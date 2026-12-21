// What this machine remembers about the terminal: it presents and starts shells
// here, so none of it is a fact about the session.

const NOTE = "rx-terminal-note";
const SHELL = "rx-terminal-shell";
const SIZE = "rx-terminal-size";

export const TERMINAL_SIZES = { min: 9, standard: 12, max: 22 } as const;

function read(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // A private window keeps the defaults, which is the answer it gives anyway.
  }
}

export const noteSeen = () => read(NOTE) === "seen";
export const seeNote = () => write(NOTE, "seen");

export const lastShell = () => read(SHELL);
export const rememberShell = (kind: string) => write(SHELL, kind);

export function terminalSize(): number {
  const n = Number(read(SIZE));
  return Number.isFinite(n) && n >= TERMINAL_SIZES.min && n <= TERMINAL_SIZES.max ? n : TERMINAL_SIZES.standard;
}

export const setTerminalSize = (n: number) => write(SIZE, String(Math.min(TERMINAL_SIZES.max, Math.max(TERMINAL_SIZES.min, Math.round(n)))));

// Commands offered on Tab and in the hint strip. They are literals, not prose,
// so they need no i18n key. The shell still owns folder-name completion.
export const BUILTIN_COMMANDS: readonly string[] = [
  "ls", "ls -la", "cd", "cd ..", "pwd", "clear", "help",
  "git status", "git log", "git diff", "git branch",
  "npm run dev", "pnpm test", "pnpm typecheck",
];

const HISTORY = "rx-terminal-history";
const HISTORY_MAX = 100;
const LINE_HEIGHT_RATIO = 1.55;

// The person's own commands, most recent first, de-duplicated. Stored here
// because the shell keeps no command list a browser can read back.
export function commandHistory(): string[] {
  try {
    const parsed: unknown = JSON.parse(read(HISTORY) || "[]");
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, HISTORY_MAX)
      : [];
  } catch {
    return [];
  }
}

export function rememberCommand(line: string): void {
  const clean = line.trim();
  if (!clean) return;
  const next = [clean, ...commandHistory().filter((x) => x !== clean)].slice(0, HISTORY_MAX);
  write(HISTORY, JSON.stringify(next));
}

// xterm's lineHeight is a multiple of fontSize. A fractional pixel height makes
// its DOM selection layer disagree with the canvas character grid, which is
// where the "drag the first line, land on the second" drift comes from. Round
// to a whole number of pixels so the two layers share one grid.
export function terminalLineHeight(size: number): number {
  return Math.round(size * LINE_HEIGHT_RATIO) / size;
}

// Also read by the interaction test: the effective font size the view uses.
export const termSizeForTest = terminalSize;

export interface CommandCompletion {
  suffix: string;
  candidates: string[];
}

/** What a hint shows for one candidate: only the part still to type, after
 *  the prefix already on the line. `npm` against `npm run dev` shows ` run
 *  dev`, not the whole command — the reader is looking for what comes next. */
export function hintTail(prefix: string, candidate: string): string {
  return candidate.slice(prefix.length);
}

/** Whether a pointer is really over a link's row band. xterm's own hit test
 *  rounds with Math.ceil, so the hand cursor can appear up to a whole row above
 *  the link. The link range is 1-based (row 1 is the first row), and the band
 *  is [start-1, end] rows measured from the screen's top. Checking it here
 *  keeps the pointer feedback on the glyph, not above it. */
export function linkHoverAt(clientY: number, screenTop: number, startRow: number, endRow: number, cellHeight: number): boolean {
  if (cellHeight <= 0) return false;
  const y = clientY - screenTop;
  return y >= (startRow - 1) * cellHeight && y < endRow * cellHeight;
}

/** Longest common prefix of a non-empty list of strings. */
function commonPrefix(values: readonly string[]): string {
  if (values.length === 0) return "";
  let prefix = values[0];
  for (const value of values.slice(1)) {
    let i = 0;
    while (i < prefix.length && i < value.length && prefix[i] === value[i]) i += 1;
    prefix = prefix.slice(0, i);
  }
  return prefix;
}

// Complete against built-ins and history. When nothing matches, return null so
// the caller passes the raw Tab to the shell for its folder-name completion.
export function completeCommand(prefix: string, history: readonly string[] = commandHistory()): CommandCompletion | null {
  if (!prefix || prefix.startsWith("-")) return null;
  const pool = Array.from(new Set([...BUILTIN_COMMANDS, ...history]));
  const matches = pool.filter((cmd) => cmd.startsWith(prefix) && cmd !== prefix);
  if (matches.length === 0) return null;
  return { suffix: commonPrefix(matches).slice(prefix.length), candidates: matches };
}
