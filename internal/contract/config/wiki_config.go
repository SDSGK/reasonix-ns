package config

// WikiConfig governs the project wiki: the machine-generated map of a
// project — its stack, its dependencies, its shape — that a new session
// starts from, so it does not scan the same tree again.
type WikiConfig struct {
	// Inject puts the wiki's orientation block in front of the model on a
	// turn. On by default; turning it off leaves the wiki on disk and the
	// manual action in the sidebar untouched.
	Inject bool `toml:"inject"`
}

// SetWikiInject turns the project wiki's orientation block on or off. The
// wiki itself stays on disk either way: only what the model is told changes.
func (c *Config) SetWikiInject(on bool) error {
	c.Wiki.Inject = on
	return nil
}
