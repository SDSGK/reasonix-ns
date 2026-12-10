package tool_test

import (
	"encoding/json"
	"os"
	"sort"
	"strings"
	"testing"

	"reasonix/internal/contract/tool"
	_ "reasonix/internal/tools/builtin"
)

// The three checks below are one rule each: a description must not name a tool
// the host no longer has, every argument it takes must say what it is, and it
// must say enough to be worth reading.

// A description that names a removed tool sends the model to a call the host
// cannot answer, and the model has no way to tell that name apart from prose.
func TestNoDescriptionNamesARemovedTool(t *testing.T) {
	retired := retiredToolNames(t)
	for _, tl := range allBuiltinTools() {
		for _, name := range descriptionNamesRetiredTool(tl.Description(), retired) {
			t.Errorf("%s names the removed tool %q: %s", tl.Name(), name, tl.Description())
		}
	}
}

// An argument whose meaning is unsaid is an argument the model guesses at, and
// a wrong guess is a failed call at best.
func TestEverySchemaPropertySaysWhatItIs(t *testing.T) {
	for _, tl := range allBuiltinTools() {
		for _, path := range schemaPropertiesMissingDescription(tl.Schema()) {
			t.Errorf("%s schema property %s has no description", tl.Name(), path)
		}
	}
}

// A description under the floor names the tool and little else, which is the
// shape the ten rewritten descriptions had before.
func TestEveryDescriptionClearsTheLengthFloor(t *testing.T) {
	for _, tl := range allBuiltinTools() {
		if n := len(tl.Description()); n < minimumDescriptionLength {
			t.Errorf("%s description is %d characters, under the %d floor: %s",
				tl.Name(), n, minimumDescriptionLength, tl.Description())
		}
	}
}

// allBuiltinTools is every tool the compile-time built-in package registers,
// including the conditional ones assembly adds: a conditional tool is a real
// tool the model may call, so a check that skipped it would leave a hole.
func allBuiltinTools() []tool.Tool {
	out := tool.Builtins()
	return append(out, tool.ConditionalTools()...)
}

// minimumDescriptionLength is the shortest a tool description may be.
const minimumDescriptionLength = 200

// retiredToolNames reads the names of removed tools from the file the backend
// and the frontend both read.
func retiredToolNames(t *testing.T) []string {
	t.Helper()
	var doc struct {
		Retired []string `json:"retired"`
	}
	readJSONFile(t, "retired_tools.json", &doc)
	return doc.Retired
}

// readJSONFile reads a JSON file beside this test, which is where the shared
// tool lists live.
func readJSONFile(t *testing.T, name string, into any) {
	t.Helper()
	raw, err := os.ReadFile(name)
	if err != nil {
		t.Fatalf("read %s: %v", name, err)
	}
	if err := json.Unmarshal(raw, into); err != nil {
		t.Fatalf("parse %s: %v", name, err)
	}
}

// schemaPropertiesMissingDescription returns the JSON paths of every property
// in a schema that carries no description, walking into nested properties,
// array items and schema-valued additionalProperties.
func schemaPropertiesMissingDescription(schema json.RawMessage) []string {
	var doc any
	if err := json.Unmarshal(schema, &doc); err != nil {
		return []string{"(schema is not JSON)"}
	}
	var out []string
	walkSchemaProperties(doc, "", &out)
	sort.Strings(out)
	return out
}

func walkSchemaProperties(node any, path string, out *[]string) {
	obj, ok := node.(map[string]any)
	if !ok {
		return
	}
	if props, ok := obj["properties"].(map[string]any); ok {
		for name, raw := range props {
			prop, _ := raw.(map[string]any)
			child := path + "." + name
			if desc, _ := prop["description"].(string); strings.TrimSpace(desc) == "" {
				*out = append(*out, child)
			}
			walkSchemaProperties(prop, child, out)
		}
	}
	if items, ok := obj["items"].(map[string]any); ok {
		walkSchemaProperties(items, path+"[]", out)
	}
	if extra, ok := obj["additionalProperties"].(map[string]any); ok {
		walkSchemaProperties(extra, path+"{}", out)
	}
}

// listSeparators are the ways one description names several tools at once.
var listSeparators = []string{", ", " or ", " and ", ", and ", "、", "，"}

// descriptionNamesRetiredTool returns the removed tool names a description
// still refers to. A name counts only where it is written the way a tool is
// written — quoted, called, or listed beside another removed name — because
// words like "task" also occur in ordinary prose.
func descriptionNamesRetiredTool(description string, retired []string) []string {
	if len(retired) == 0 {
		return nil
	}
	known := make(map[string]bool, len(retired))
	for _, n := range retired {
		known[n] = true
	}
	var out []string
	seen := map[string]bool{}
	report := func(name string) {
		if name == "" || seen[name] {
			return
		}
		seen[name] = true
		out = append(out, name)
	}
	for _, name := range retired {
		// A quoted or called name is a tool, whatever else is around it.
		if strings.Contains(description, "`"+name+"`") || strings.Contains(description, name+"(") {
			report(name)
		}
		// A name listed beside another tool names tools too: one of the two
		// cannot be prose, and a description that lists them both meant the
		// tools. The one it is listed beside may be a tool that still exists -
		// "(bash or task)" names the two of them the same way "task" beside
		// "fleet" did.
		for _, other := range toolNamesBeside {
			if other == name {
				continue
			}
			for _, sep := range listSeparators {
				if strings.Contains(description, name+sep+other) || strings.Contains(description, other+sep+name) {
					report(name)
				}
			}
		}
	}
	sort.Strings(out)
	return out
}

// toolNamesBeside are the tools a removed name can be listed beside: the ones
// the host still has. A description that puts a removed name next to one of
// them is naming tools, not prose.
var toolNamesBeside = func() []string {
	out := make([]string, 0, len(tool.Builtins()))
	for _, tl := range tool.Builtins() {
		out = append(out, tl.Name())
	}
	return out
}()
