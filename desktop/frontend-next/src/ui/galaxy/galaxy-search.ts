import { useEffect, useState } from "react";
import { pinyin } from "pinyin-pro";
import type { GalaxyProject } from "./types";

/** Full pinyin and initials of the Chinese characters in a string. */
export function pinyinForms(text: string): string[] {
  if (!/[一-鿿]/.test(text)) return [];
  const full = pinyin(text, { toneType: "none", type: "array" }).join("").toLowerCase();
  const initials = pinyin(text, { pattern: "first", toneType: "none", type: "array" }).join("").toLowerCase();
  return [...new Set([full, initials])];
}

/** Normalise a query: strip spaces so "you yu" matches "youyu". */
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "");

/** Match a project by name, Chinese alias, alias pinyin, path and port. */
export function matchGalaxyProject(
  p: GalaxyProject,
  query: string,
  alias?: string,
): boolean {
  const q = norm(query);
  if (!q) return true;
  const aliasText = alias?.trim() ?? "";
  const direct = [p.name, aliasText, p.dir, p.group, String(p.port ?? ""), p.type]
    .join(" ").toLowerCase();
  if (direct.includes(q)) return true;
  for (const chinese of [aliasText, p.name]) {
    if (!/[一-鿿]/.test(chinese)) continue;
    for (const form of pinyinForms(chinese)) {
      if (form.includes(q)) return true;
    }
  }
  return false;
}

/** Throttle a fast-changing value (typing) without blocking the input. */
export function useThrottledValue<T>(value: T, ms = 180): T {
  const [held, setHeld] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setHeld(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return held;
}
