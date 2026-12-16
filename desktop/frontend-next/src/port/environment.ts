// One runtime startup detection found, as the settings page shows it. Path is
// where the binary resolved; a version can live in a version-manager directory
// and be off PATH, which is why found and offPath are separate facts.
export interface EnvironmentRuntime {
  binary: string;
  version: string;
  path: string;
  found: boolean;
  offPath?: boolean;
  otherVersions?: string[];
  error?: string;
}

// The read-only view of startup detection: the runtimes, the configured inputs
// that shaped them, and the exact section fed to the model for copying into a
// conversation as evidence.
export interface EnvironmentReport {
  runtimes: EnvironmentRuntime[];
  os: string;
  enabled: boolean;
  probes: string[];
  extraPaths?: string[];
  prompt: string;
}

// The two reads the settings page needs: the cached view boot wrote, and a
// forced re-probe that observes the machine now and refreshes that view.
export interface EnvironmentPort {
  environment(): Promise<EnvironmentReport>;
  refreshEnvironment(): Promise<EnvironmentReport>;
}
