package tool

import (
	_ "embed"
	"encoding/json"
)

//go:embed retired_tools.json
var retiredToolsJSON []byte

// retiredToolDoc is the retired-name list as stored in retired_tools.json. The
// file carries a comment key for the reader; the decoder ignores it.
type retiredToolDoc struct {
	Retired []string `json:"retired"`
}

// retiredToolNames is the set of tools that existed and were removed.
var retiredToolNames = func() map[string]bool {
	var doc retiredToolDoc
	if err := json.Unmarshal(retiredToolsJSON, &doc); err != nil {
		return map[string]bool{}
	}
	out := make(map[string]bool, len(doc.Retired))
	for _, n := range doc.Retired {
		out[n] = true
	}
	return out
}()

// IsRetiredToolName reports whether name is a tool that was removed. A
// description that still names one sends the model to a call the host cannot
// answer, so a removal is recorded in this one file.
func IsRetiredToolName(name string) bool { return retiredToolNames[name] }
