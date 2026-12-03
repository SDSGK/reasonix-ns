package control

import (
	"reasonix/internal/contract/config"
)

// WikiSettings is the user's [wiki] section with its defaults resolved. Only
// the user file is read: a project file cannot turn the injection on or off.
type WikiSettings struct {
	// Inject says whether a project's wiki is put in front of the model.
	Inject bool `json:"inject"`
	// Path is the user config file the setting lives in.
	Path string `json:"path"`
}

// WikiSettings reads the user's wiki setting.
func (c *Controller) WikiSettings() WikiSettings {
	path := config.UserConfigPath()
	cfg := config.LoadForEdit(path)
	return WikiSettings{Inject: cfg.Wiki.Inject, Path: path}
}

// SaveWikiSettings persists the section. The switch takes effect at once: the
// running session reads it back on its next turn, so a user who turns the
// injection off does not have to reopen the conversation to see it.
func (c *Controller) SaveWikiSettings(in WikiSettings) error {
	unlock := config.LockUserConfigEdits()
	defer unlock()
	path := config.UserConfigPath()
	cfg := config.LoadForEdit(path)
	if err := cfg.SetWikiInject(in.Inject); err != nil {
		return err
	}
	if err := cfg.SaveTo(path); err != nil {
		return err
	}
	c.SetWikiInject(in.Inject)
	return nil
}

// SetWikiInject turns the injection on or off for this session.
func (c *Controller) SetWikiInject(on bool) {
	c.wiki.setEnabled(on)
}
