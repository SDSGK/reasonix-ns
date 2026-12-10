package fetchchain

import (
	"encoding/json"
	"strings"
	"testing"
)

// The chain tool is registered when a session is built, so the guards over
// the compile-time built-ins never see it. Its own description and schema are
// checked here: a tool the model may call is a tool it has to be told about.
func TestTheChainToolSaysWhatItIs(t *testing.T) {
	tool := &Chain{}
	description := tool.Description()
	if len(description) < 150 {
		t.Fatalf("the description is %d characters: a tool the model may call needs to say what it does", len(description))
	}
	if !strings.Contains(description, "http") && !strings.Contains(description, "HTTP") {
		t.Errorf("the description does not say what it reads:\n%s", description)
	}

	var schema struct {
		Properties map[string]struct {
			Description string `json:"description"`
		} `json:"properties"`
	}
	if err := json.Unmarshal(tool.Schema(), &schema); err != nil {
		t.Fatalf("the schema is not JSON: %v", err)
	}
	if len(schema.Properties) == 0 {
		t.Fatal("the schema names no arguments")
	}
	for name, prop := range schema.Properties {
		if strings.TrimSpace(prop.Description) == "" {
			t.Errorf("argument %q has no description", name)
		}
	}
}
