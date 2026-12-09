package tool_test

import (
	"strings"
	"testing"
)

// The settings page names a tool by what it does, and the names it may show
// live in one file both sides read. These two checks keep that file honest
// from the backend's side.

// A tool the backend registers without a line on the list leaves the settings
// page showing the model-facing description instead of the interface's own
// wording, so the list has to cover the registry.
func TestTheSettingsToolListCoversEveryRegisteredTool(t *testing.T) {
	listed := map[string]bool{}
	for _, name := range settingsToolNames(t) {
		listed[name] = true
	}
	var missing []string
	for _, tl := range allBuiltinTools() {
		if !listed[tl.Name()] {
			missing = append(missing, tl.Name())
		}
	}
	for _, name := range missing {
		t.Errorf("%s is a registered tool but not on the settings list", name)
	}
}

// A removed tool stays removed, and a name on the list has to read like a
// tool name: one with punctuation would never match a registry name, so the
// list would carry a line that can never fire.
func TestTheSettingsToolListCarriesOnlyRealToolNames(t *testing.T) {
	removed := map[string]bool{}
	for _, name := range retiredToolNames(t) {
		removed[name] = true
	}
	for _, name := range settingsToolNames(t) {
		if removed[name] {
			t.Errorf("%s was removed but is still on the settings list", name)
		}
		if name != strings.TrimSpace(name) || name == "" {
			t.Errorf("settings tool name %q is not a plain name", name)
			continue
		}
		for _, r := range name {
			if !(r >= 'a' && r <= 'z') && !(r >= '0' && r <= '9') && r != '_' {
				t.Errorf("settings tool name %q carries %q, which no registry would use", name, r)
			}
		}
	}
}

// settingsToolNames reads the names the settings page may list from the file
// the backend and the frontend both read.
func settingsToolNames(t *testing.T) []string {
	t.Helper()
	var doc struct {
		Tools []string `json:"tools"`
	}
	readJSONFile(t, "settings_tools.json", &doc)
	return doc.Tools
}
