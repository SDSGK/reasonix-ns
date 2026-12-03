package skill

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"reasonix/internal/contract/tool"
)

type builtinTestTool struct {
	name     string
	readOnly bool
}

func (t builtinTestTool) Name() string        { return t.name }
func (t builtinTestTool) Description() string { return t.name }
func (t builtinTestTool) Schema() json.RawMessage {
	return json.RawMessage(`{"type":"object"}`)
}
func (t builtinTestTool) Execute(context.Context, json.RawMessage) (string, error) {
	return "", nil
}
func (t builtinTestTool) ReadOnly() bool { return t.readOnly }

// TestBuiltinReviewSkillsDeclareReadOnly pins the tool-boundary contract behind
// the review/security-review "Read-only" promise: runners select the read-only
// subagent registry from this flag, so losing it silently re-opens writer bash.
func TestBuiltinReviewSkillsDeclareReadOnly(t *testing.T) {
	want := map[string]bool{
		"explore":         false,
		"research":        false,
		"review":          true,
		"security-review": true,
	}
	for _, sk := range builtinSkills() {
		expected, tracked := want[sk.Name]
		if !tracked {
			continue
		}
		if sk.ReadOnly != expected {
			t.Errorf("builtin %q ReadOnly = %v, want %v", sk.Name, sk.ReadOnly, expected)
		}
	}
}

// The subagent skill is the only place that tells a model how to hand work to
// a sub-agent, so the shape of the dispatch is part of its contract: tasks is
// a list, not a map of named entries. A body that dropped the array would
// send the next model back to guessing.
func TestBuiltinSubagentSkillStatesTheDispatchShape(t *testing.T) {
	var subagent Skill
	for _, sk := range builtinSkills() {
		if sk.Name == "subagent" {
			subagent = sk
			break
		}
	}
	if subagent.Name == "" {
		t.Fatal("the subagent skill is not among the built-ins")
	}
	if subagent.RunAs != RunInline {
		t.Errorf("subagent RunAs = %v, want %v: it hands work over from the parent loop", subagent.RunAs, RunInline)
	}
	if strings.TrimSpace(subagent.Description) == "" {
		t.Error("subagent has an empty description; the skill index would show nothing")
	}
	for _, want := range []string{"spawn_agents", "JSON ARRAY", "read_subagent_result"} {
		if !strings.Contains(subagent.Body, want) {
			t.Errorf("the subagent body never mentions %q:\n%s", want, subagent.Body)
		}
	}
	// A trigger set that misses the user's own words leaves the skill to be
	// found by its name alone.
	joined := strings.Join(subagent.Triggers, " ")
	for _, want := range []string{"subagent", "子代理"} {
		if !strings.Contains(joined, want) {
			t.Errorf("the subagent triggers name no %q:\n%s", want, joined)
		}
	}
}

// The built-in explains the tool. Orchestrating a batch — when to fan out,
// how to split it, what each piece's acceptance command is — is a method, and
// a method belongs to the skill that owns it. Folding it in here would make
// the built-in answer a question it should leave to a method skill.
func TestBuiltinSubagentSkillStaysAtTheToolLevel(t *testing.T) {
	for _, sk := range builtinSkills() {
		if sk.Name != "subagent" {
			continue
		}
		for _, advanced := range []string{"acceptance command", "run_in_background", "dependency", "how to operate"} {
			if strings.Contains(strings.ToLower(sk.Body), advanced) {
				t.Errorf("the subagent body drifts into orchestration (%q); that method belongs to its own skill:\n%s", advanced, sk.Body)
			}
		}
		return
	}
	t.Fatal("the subagent skill is not among the built-ins")
}

func TestCodeGraphReadToolsRequireKnownNameAndReadOnly(t *testing.T) {
	reg := tool.NewRegistry()
	reg.Add(builtinTestTool{name: "mcp__codegraph__symbols", readOnly: true})
	reg.Add(builtinTestTool{name: "codegraph_search", readOnly: true})
	reg.Add(builtinTestTool{name: "mcp__codegraph__write_index", readOnly: false})
	reg.Add(builtinTestTool{name: "mcp__other__codegraph_search", readOnly: true})

	got := CodeGraphReadTools(reg)
	want := []string{"codegraph_search", "mcp__codegraph__symbols"}
	if len(got) != len(want) {
		t.Fatalf("CodeGraphReadTools = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("CodeGraphReadTools = %v, want %v", got, want)
		}
	}
}

func TestBuiltinSkillsIncludeCodeGraphHintAndToolsWhenDiscovered(t *testing.T) {
	reg := tool.NewRegistry()
	reg.Add(builtinTestTool{name: "mcp__codegraph__symbols", readOnly: true})

	var explore Skill
	for _, sk := range builtinSkills() {
		if sk.Name == "explore" {
			explore = sk
			break
		}
	}
	if explore.Name == "" {
		t.Fatal("explore skill not found")
	}
	if strings.Contains(explore.Body, "Optional installed code graph MCP tools") {
		t.Fatalf("base explore body should not include session-specific codegraph hint:\n%s", explore.Body)
	}
	for _, name := range explore.AllowedTools {
		if name == "mcp__codegraph__symbols" {
			t.Fatalf("base explore allowed tools = %v, should not include session-specific codegraph tool", explore.AllowedTools)
		}
	}

	explore = WithCodeGraphTools(explore, CodeGraphReadTools(reg))
	if !strings.Contains(explore.Body, "Optional installed code graph MCP tools") {
		t.Fatalf("explore body missing optional codegraph hint:\n%s", explore.Body)
	}
	for _, want := range []string{
		"use LSP for language semantics",
		"use code graph tools first for call graph, impact analysis, and architecture relationships",
		"use code_index only as the built-in outline/definition-candidate fallback",
	} {
		if !strings.Contains(explore.Body, want) {
			t.Fatalf("explore body missing priority hint %q:\n%s", want, explore.Body)
		}
	}
	found := slices.Contains(explore.AllowedTools, "mcp__codegraph__symbols")
	if !found {
		t.Fatalf("explore allowed tools = %v, want codegraph tool", explore.AllowedTools)
	}
}

func TestWithCodeGraphToolsOnlyTouchesCodeReadingBuiltins(t *testing.T) {
	initSkill := Skill{Name: "init", Scope: ScopeBuiltin, Body: "body", AllowedTools: []string{"read_file"}}
	got := WithCodeGraphTools(initSkill, []string{"mcp__codegraph__symbols"})
	if strings.Contains(got.Body, "Optional installed code graph MCP tools") {
		t.Fatalf("init skill should not receive codegraph hint:\n%s", got.Body)
	}
	if len(got.AllowedTools) != 1 || got.AllowedTools[0] != "read_file" {
		t.Fatalf("init allowed tools = %v, want unchanged", got.AllowedTools)
	}
}

func TestWithCodeGraphToolsSkipsUserSkillOverrides(t *testing.T) {
	sk := Skill{Name: "explore", Scope: ScopeProject, Body: "user body", AllowedTools: []string{"read_file"}}
	got := WithCodeGraphTools(sk, []string{"mcp__codegraph__symbols"})
	if strings.Contains(got.Body, "Optional installed code graph MCP tools") {
		t.Fatalf("project skill override should not receive codegraph hint:\n%s", got.Body)
	}
	if len(got.AllowedTools) != 1 || got.AllowedTools[0] != "read_file" {
		t.Fatalf("project skill override allowed tools = %v, want unchanged", got.AllowedTools)
	}
}

func TestWithCodeGraphToolsIsIdempotent(t *testing.T) {
	sk := Skill{Name: "explore", Scope: ScopeBuiltin, Body: "body", AllowedTools: []string{"read_file"}}
	sk = WithCodeGraphTools(sk, []string{"mcp__codegraph__symbols"})
	sk = WithCodeGraphTools(sk, []string{"mcp__codegraph__symbols"})
	if got := strings.Count(sk.Body, optionalCodeGraphHint); got != 1 {
		t.Fatalf("codegraph hint count = %d, want 1; body:\n%s", got, sk.Body)
	}
	count := 0
	for _, name := range sk.AllowedTools {
		if name == "mcp__codegraph__symbols" {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("codegraph tool count = %d, want 1; allowed=%v", count, sk.AllowedTools)
	}
}

// The bodies name a version control only through the Workspace fact the host
// supplies. An unconditional `git status` here is the review telling a
// Perforce or jj workspace to run a command that cannot work there.
func TestReviewBodiesDeferDiscoveryToTheWorkspaceFact(t *testing.T) {
	for name, body := range map[string]string{
		"review":          builtinReviewBody,
		"security-review": builtinSecurityReviewBody,
	} {
		if !strings.Contains(body, "Workspace section") {
			t.Errorf("%s body does not defer to the Workspace fact", name)
		}
		if !strings.Contains(body, `Under "none"`) {
			t.Errorf("%s body has no answer for a workspace with no version control", name)
		}
	}
}
