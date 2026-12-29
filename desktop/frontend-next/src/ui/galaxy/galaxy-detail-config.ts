import type { ProjectSettings } from "./ProjectDetail";

/** Launch fields a star inherits from global settings unless overridden. */
export const INHERITED_KEYS = ["jdk", "xmx", "xms", "vmArgs", "buildArgs"] as const;
export const DETECTED_KEYS = ["contextPath", "buildScript"] as const;
export const OWN_KEYS = ["programArgs", "notes", "preLaunchCommand"] as const;
export type InheritedKey = typeof INHERITED_KEYS[number];

export function inheritedDefaults(settings: Record<string, unknown>): ProjectSettings {
  const str = (k: string) => typeof settings[k] === "string" ? settings[k] as string : "";
  return {
    jdk: str("defaultJdk"), xmx: str("defaultXmx"), xms: str("defaultXms"),
    vmArgs: str("defaultVmArgs"), buildArgs: str("defaultBuildArgs"),
  };
}

/** Effective launch values: per-project override, then kernel echo, then global default. */
export function mergeProjectSettings(
  base: ProjectSettings, defaults: ProjectSettings, overrides: ProjectSettings,
): ProjectSettings {
  const out: ProjectSettings = { ...defaults, ...base };
  for (const k of [...INHERITED_KEYS, ...DETECTED_KEYS]) {
    const v = overrides[k] || base[k] || defaults[k];
    if (v) out[k] = v; else delete out[k];
  }
  return out;
}

/** Only customised inherited fields are written; blanks release the override. */
export function projectConfigToSave(
  draft: ProjectSettings, custom: ReadonlySet<string>,
): ProjectSettings {
  const cfg: Record<string, unknown> = { enabled: draft.enabled !== false, port: draft.port ?? null };
  for (const k of INHERITED_KEYS) cfg[k] = custom.has(k) ? (draft[k] ?? "") : "";
  for (const k of [...DETECTED_KEYS, ...OWN_KEYS]) cfg[k] = draft[k] ?? "";
  return cfg;
}
