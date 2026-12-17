package control

import "reasonix/internal/contract/config"

// DefaultModeSettings is whether a new conversation starts in plan mode, as the
// user file records it. It is the user's alone: a project file cannot set it, so
// there is no second effective value.
type DefaultModeSettings struct {
	Plan bool   `json:"plan"`
	Path string `json:"path"`
}

// DefaultModeSettings reads [agent] default_mode from the user file.
func (c *Controller) DefaultModeSettings() DefaultModeSettings {
	path := config.UserConfigPath()
	return DefaultModeSettings{Plan: config.LoadForEdit(path).DefaultPlanMode(), Path: path}
}

// ModeExplicit reports whether the person has ever chosen plan/agent by hand.
// A finished plan keeps the gate on only until they do; afterwards their choice
// stands and the product stops overriding it.
func (c *Controller) ModeExplicit() bool {
	return c != nil && c.modeState.explicit.Load()
}

// RestoreModeChoice loads the persisted hand-picked-mode fact when a session
// opens. Tests that build a controller directly never call this, so their
// default is "not chosen" regardless of the developer's own config file.
func (c *Controller) RestoreModeChoice() {
	if c != nil && config.LoadForEdit(config.UserConfigPath()).ModeExplicitChoice() {
		c.modeState.explicit.Store(true)
	}
}

/** RecordModeChoice persists that the person chose a mode by hand. Only the
 *  UI's explicit /plan toggle calls this; system switches do not. */
func (c *Controller) RecordModeChoice(plan bool) error {
	unlock := config.LockUserConfigEdits()
	defer unlock()
	path := config.UserConfigPath()
	cfg := config.LoadForEdit(path)
	cfg.SetModeExplicit()
	c.modeState.explicit.Store(true)
	mode := "normal"
	if plan {
		mode = "plan"
	}
	if err := cfg.SetDefaultMode(mode); err != nil {
		return err
	}
	return cfg.SaveTo(path)
}

// SaveDefaultModeSettings persists the choice to the user file; the next new
// conversation reads it.
func (c *Controller) SaveDefaultModeSettings(plan bool) error {
	unlock := config.LockUserConfigEdits()
	defer unlock()
	path := config.UserConfigPath()
	cfg := config.LoadForEdit(path)
	mode := "normal"
	if plan {
		mode = "plan"
	}
	if err := cfg.SetDefaultMode(mode); err != nil {
		return err
	}
	return cfg.SaveTo(path)
}
