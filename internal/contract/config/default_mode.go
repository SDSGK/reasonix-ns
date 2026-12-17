package config

import (
	"fmt"
	"strings"
)

// DefaultPlanMode reports whether a new conversation starts in plan mode. Any
// other value, including a misspelt one, is the default: it starts normally.
func (c *Config) DefaultPlanMode() bool {
	return c != nil && strings.EqualFold(strings.TrimSpace(c.Agent.DefaultMode), "plan")
}

// ModeExplicit reports whether the person has ever picked a mode by hand.
// Before that, a finished plan returns to plan mode so the next change is
// gated again; after it, their last choice stands.
func (c *Config) ModeExplicitChoice() bool { return c != nil && c.Agent.ModeExplicit }

// SetModeExplicit records that the person chose a mode by hand. System-driven
// switches (a finished plan, a resume, a goal) never call this — only the UI's
// explicit mode toggle does, through the /plan endpoint.
func (c *Config) SetModeExplicit() {
	if c != nil {
		c.Agent.ModeExplicit = true
	}
}

// SetDefaultMode records how new conversations start: "normal" or "plan". A goal
// needs an objective, so it cannot be a default.
func (c *Config) SetDefaultMode(mode string) error {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "normal":
		c.Agent.DefaultMode = "normal"
	case "plan":
		c.Agent.DefaultMode = "plan"
	default:
		return fmt.Errorf("default_mode %q: want normal or plan", mode)
	}
	return nil
}

// SetModeExplicitValue sets the flag from a settings write. The normal path
// uses SetModeExplicit (no argument) from the /plan handler.
func (c *Config) SetModeExplicitValue(v bool) error {
	if c != nil {
		c.Agent.ModeExplicit = v
	}
	return nil
}
