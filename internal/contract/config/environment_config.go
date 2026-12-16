package config

// EnvironmentConfig controls startup environment reporting and network facts.
type EnvironmentConfig struct {
	Enabled *bool             `toml:"enabled"`
	Offline bool              `toml:"offline"`
	Tools   map[string]string `toml:"tools"`
	// Probes, when set, replaces the built-in version-command list. Each entry
	// must be a static command (no shell) and runs under the same 2s timeout.
	Probes []string `toml:"probes"`
	// ExtraPaths are additional glob patterns scanned for version-managed
	// runtimes beyond the built-in nvm/pyenv/rbenv/… families.
	ExtraPaths []string `toml:"extra_paths"`
}
