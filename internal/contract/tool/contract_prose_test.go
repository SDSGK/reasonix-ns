package tool_test

import (
	"os"
	"regexp"
	"testing"

	"reasonix/internal/contract/tool"
)

// The table of the contract document is generated from the registry and a test
// compares it byte for byte. The prose around it was written by hand and
// drifted: it kept calling tools "provider-visible" that the provider schema
// does not carry, and it kept naming tools that no longer exist.
var backtickedName = regexp.MustCompile("`([a-z][a-z0-9_]*)`")

// A tool that was removed must not be named in a document a model or a reader
// is told to follow.
func TestTheContractDocumentNamesNoRemovedTool(t *testing.T) {
	doc, err := os.ReadFile("../../../docs/TOOL_CONTRACT.md")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range namesIn(string(doc)) {
		if tool.IsRetiredToolName(name) {
			t.Errorf("the contract document names %q, which was removed", name)
		}
	}
}

// The skill that troubleshoots the host names the tools the host has.
func TestTheGuideSkillNamesNoRemovedTool(t *testing.T) {
	doc, err := os.ReadFile("../../../internal/ext/skill/builtincontent/reasonix-guide/SKILL.md")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range namesIn(string(doc)) {
		if tool.IsRetiredToolName(name) {
			t.Errorf("the guide skill names %q, which was removed", name)
		}
	}
}

// namesIn are the backticked names in a document that read as a tool name:
// a word in code font that is made of lower-case letters and underscores.
func namesIn(doc string) []string {
	var out []string
	for _, match := range backtickedName.FindAllStringSubmatch(doc, -1) {
		out = append(out, match[1])
	}
	return out
}
