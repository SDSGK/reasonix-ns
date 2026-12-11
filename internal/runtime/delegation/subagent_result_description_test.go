package delegation

import (
	"encoding/json"
	"strings"
	"testing"
)

// The result tool is registered at session build time (delegation_tools.go),
// so the guards over the compile-time built-ins never see it. Its own
// description and schema are checked here: a tool the model may call is a tool
// it has to be told about, in the same terms the fetchchain and websearch
// runtime tools are guarded in their own packages.
func TestTheSubagentResultToolSaysWhatItIs(t *testing.T) {
	tl := &SubagentResultTool{}
	description := tl.Description()

	// The floor matches the built-in description guard: a tool that only
	// names itself gives the model nothing to decide when to call it.
	if n := len(description); n < 200 {
		t.Errorf("the description is %d characters, under the 200 floor", n)
	}

	// It has to say what it reads and how to address the result, or the model
	// cannot tell it apart from the spawn reference it consumes.
	if !strings.Contains(description, "sub-agent") && !strings.Contains(description, "Subagent") {
		t.Errorf("the description does not say what it reads:\n%s", description)
	}
	if !strings.Contains(description, "spawn_agents") {
		t.Errorf("the description does not say where the reference comes from:\n%s", description)
	}
	// wait_seconds is what turns polling into one blocking call: if the
	// description drops it, the model goes back to loop-reading and hits the
	// twenty-round no-progress stop this tool exists to avoid.
	if !strings.Contains(description, "wait_seconds") {
		t.Errorf("the description does not mention wait_seconds:\n%s", description)
	}

	var schema struct {
		Properties map[string]struct {
			Description string `json:"description"`
		} `json:"properties"`
	}
	if err := json.Unmarshal(tl.Schema(), &schema); err != nil {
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
	// The new parameter must be described in the schema too, not only in the
	// prose: a model reads the schema to fill the call.
	if prop, ok := schema.Properties["wait_seconds"]; !ok || strings.TrimSpace(prop.Description) == "" {
		t.Errorf("the schema does not describe wait_seconds")
	}
}
