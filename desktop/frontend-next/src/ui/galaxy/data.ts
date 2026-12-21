import type { GalaxyProject, GalaxySettings, Toolchain } from "./types";

// The galaxy draws two families of stars from one list. Console entries come
// first so a workspace with the same id cannot hide a launched console star.
function sourceOrder(project: GalaxyProject): number {
  return project.source === "console" ? 0 : 1;
}

/**
 * Combine console projects with Reasonix workspaces. Each id survives once —
 * the first occurrence wins — and all console entries precede workspaces.
 */
export function mergeProjects(consoleProjects: GalaxyProject[], workspaces: GalaxyProject[]): GalaxyProject[] {
  const seen = new Set<string>();
  const merged: GalaxyProject[] = [];
  for (const project of [...consoleProjects, ...workspaces]) {
    if (!project || seen.has(project.id)) continue;
    seen.add(project.id);
    merged.push(project);
  }
  // Stable in-place insertion sort keeps each group's original order.
  for (let i = 1; i < merged.length; i++) {
    if (sourceOrder(merged[i]) >= sourceOrder(merged[i - 1])) continue;
    const [item] = merged.splice(i, 1);
    merged.splice(i - 1, 0, item);
  }
  return merged;
}

function filled(value: string | undefined | null): boolean {
  return typeof value === "string" && value.trim() !== "";
}

/**
 * Fill only the empty toolchain fields of the current settings. A value the
 * user typed is never replaced by a detected suggestion; detected JDKs are
 * merged under absent keys for the same reason.
 */
export function inheritToolchain(detected: Toolchain, current: GalaxySettings): GalaxySettings {
  const jdks = { ...(detected.jdks ?? {}) };
  for (const [name, home] of Object.entries(current.jdks ?? {})) {
    if (filled(home)) jdks[name] = home;
  }
  // javaHome is a suggestion for the default JDK's home, not a settings field
  // of its own: fill it only when that JDK has no home at all.
  const defaultJdk = current.defaultJdk;
  if (defaultJdk && !filled(jdks[defaultJdk]) && filled(detected.javaHome)) {
    jdks[defaultJdk] = detected.javaHome;
  }
  return {
    ...current,
    mavenHome: filled(current.mavenHome) ? current.mavenHome : detected.mavenHome,
    nodeHome: filled(current.nodeHome) ? current.nodeHome : detected.nodeBin,
    tomcatHome: filled(current.tomcatHome) ? current.tomcatHome : detected.tomcatHome,
    jdks,
  };
}
