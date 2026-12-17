// A context window is stored and sent as a token count. The field in front of
// it may show byte / KB / MB so a reader can type 128 instead of 131072; this
// module is the only place that turns a display value into tokens and back.
// Binary units throughout: the kernel counts 1 KB as 1024, not 1000.

export type ContextUnit = "byte" | "KB" | "MB";

export const CONTEXT_UNITS: readonly ContextUnit[] = ["byte", "KB", "MB"];

const MULTIPLIER: Record<ContextUnit, number> = {
  byte: 1,
  KB: 1024,
  MB: 1024 * 1024,
};

/** Display value × unit → the token count the kernel stores. */
export function toTokens(value: string, unit: ContextUnit): number {
  const n = Number(value.trim());
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * MULTIPLIER[unit]);
}

/** The token count shown beside the input while a reader types. */
export function tokenPreview(value: string, unit: ContextUnit): string {
  return toTokens(value, unit).toLocaleString("en-US");
}

/** A stored token count written in the field's unit: 1048576 tokens read as
 *  "1" when the unit is MB. Keeps up to 2 decimals so a value that was typed
 *  in another unit still round-trips closely; 0 is the empty field. */
export function tokensToDisplay(tokens: string, unit: ContextUnit): string {
  const n = Number(tokens);
  if (!tokens || !Number.isFinite(n) || n <= 0) return tokens === "0" ? "" : tokens;
  if (unit === "byte") return String(n);
  const shown = n / MULTIPLIER[unit];
  return String(Math.round(shown * 100) / 100);
}
