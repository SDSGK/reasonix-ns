package tool

import (
	_ "embed"
	"encoding/json"
)

//go:embed settings_tools.json
var settingsToolsJSON []byte

// settingsToolDoc is the settings-page tool list as stored in
// settings_tools.json. The file carries a comment key the decoder ignores.
type settingsToolDoc struct {
	Tools []string `json:"tools"`
}

// settingsToolNames is the set of tools the settings page may list.
var settingsToolNames = func() map[string]bool {
	var doc settingsToolDoc
	if err := json.Unmarshal(settingsToolsJSON, &doc); err != nil {
		return map[string]bool{}
	}
	out := make(map[string]bool, len(doc.Tools))
	for _, n := range doc.Tools {
		out[n] = true
	}
	return out
}()

// IsKnownToolName reports whether the backend knows a tool by this name: the
// settings list carries the built-in and the host-owned tools, and a
// connection namespace carries the ones an MCP server or a plugin runtime
// serves. A name in neither is one nothing registered.
func IsKnownToolName(name string) bool {
	return settingsToolNames[name] || IsConnectionName(name)
}
