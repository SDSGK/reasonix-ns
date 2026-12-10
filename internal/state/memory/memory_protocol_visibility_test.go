package memory

import (
	"regexp"
	"testing"

	"reasonix/internal/contract/tool"
	_ "reasonix/internal/tools/builtin"
)

// A name the model is told to call is a name it will call. When the prompt
// teaches a tool the provider schema does not carry and the index does not
// name either, the model asks for something the host cannot answer.
//
// Only the names that are tools are read: an index id (tool:remember) and a
// name the text calls a tool ("the `memory` tool"). The others in the prompt
// are the actions one tool takes, not tools of their own.
var (
	indexedToolName = regexp.MustCompile("`tool:([a-z][a-z0-9_]*)`")
	namedToolName   = regexp.MustCompile("`([a-z][a-z0-9_]*)` tool")
)

// The tools the model can reach: the built-ins, and the ones a session
// registers when its configuration asks for them.
func reachableTools() map[string]bool {
	out := map[string]bool{}
	for _, tl := range tool.Builtins() {
		out[tl.Name()] = true
	}
	for _, name := range []string{
		"memory", "remember", "forget",
		"spawn_agents", "read_subagent_result",
		"advisor", "run_script",
		"list_peers", "send_peer_message", "dispatch_to_project", "open_projects",
	} {
		out[name] = true
	}
	return out
}

// The protocol is the standing instruction that reaches every turn, so a tool
// it names has to be one the model can call.
func TestTheMemoryProtocolNamesOnlyToolsTheModelCanCall(t *testing.T) {
	reachable := reachableTools()
	names := map[string]bool{}
	for _, match := range indexedToolName.FindAllStringSubmatch(memoryProtocol, -1) {
		names[match[1]] = true
	}
	for _, match := range namedToolName.FindAllStringSubmatch(memoryProtocol, -1) {
		names[match[1]] = true
	}
	for name := range names {
		if !reachable[name] {
			t.Errorf("the memory protocol names %q, which the model cannot call", name)
		}
	}
}
