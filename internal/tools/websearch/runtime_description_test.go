package websearch

import (
	"encoding/json"
	"strings"
	"testing"
)

// The chain tool and the plain one are registered when a session is built, so
// the guards over the compile-time built-ins never see them. Their own
// descriptions and schemas are checked here: a tool the model may call is a
// tool it has to be told about.
func TestTheRuntimeToolsSayWhatTheyAre(t *testing.T) {
	for _, tool := range []interface {
		Description() string
		Schema() json.RawMessage
	}{
		&Chain{},
		&Tool{},
	} {
		description := tool.Description()
		if len(description) < 150 {
			t.Errorf("a description is %d characters: a tool the model may call needs to say what it does", len(description))
		}
		var schema struct {
			Properties map[string]struct {
				Description string `json:"description"`
			} `json:"properties"`
		}
		if err := json.Unmarshal(tool.Schema(), &schema); err != nil {
			t.Fatalf("a schema is not JSON: %v", err)
		}
		if len(schema.Properties) == 0 {
			t.Error("a schema names no arguments")
		}
		for name, prop := range schema.Properties {
			if strings.TrimSpace(prop.Description) == "" {
				t.Errorf("argument %q has no description", name)
			}
		}
	}
}
