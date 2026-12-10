package usecap

import (
	"slices"
	"strings"

	"reasonix/internal/contract/tool"
)

// deferredIndexTools are the built-ins a model reaches for by name before it
// searches: hidden from the provider schema, so without a line here a
// directly visible browser is the only way it can see to read a URL.
//
// Every built-in that the provider schema does not carry is here. A tool left
// out is a tool the model does not know exists, and it is written down rather
// than remembered: the test below fails when one is missing.
var deferredIndexTools = []string{
	"web_fetch", "web_search", "browser_open", "browser_read", "browser_act",
	"computer_read", "computer_act",
	"grep", "glob", "ls", "present_files", "setting", "compress", "context_budget",
	"read_video", "import_web_image", "render_chart", "view_image",
	"multi_edit", "move_file", "delete_range", "delete_symbol", "notebook_edit",
	"code_index",
	// The tools a session registers when its configuration asks for them, and
	// the ones the sub-agent entry points. They are in the index for the same
	// reason the rest are: a tool the provider schema does not carry is a tool
	// the model has to be told about.
	"memory", "remember", "forget",
	"spawn_agents", "read_subagent_result",
	"advisor", "run_script",
	"list_peers", "send_peer_message", "dispatch_to_project", "open_projects",
}

// deferredIndexExceptions are the tools that are hidden from the provider and
// deliberately not indexed, each with the reason it is left out. An exception
// is written down here on purpose: a tool missing from both lists is a tool
// the model cannot find, and the test below is what says so.
var deferredIndexExceptions = map[string]string{}

// DeferredIndexTools are the tools the description names by id, and
// DeferredIndexExceptions the hidden ones deliberately left out of it. The
// test that keeps the two honest reads them from here.
func DeferredIndexTools() []string {
	return slices.Clone(deferredIndexTools)
}

// DeferredIndexExceptions are the hidden tools that are not indexed, each with
// the reason it is left out.
func DeferredIndexExceptions() map[string]string {
	out := make(map[string]string, len(deferredIndexExceptions))
	for name, reason := range deferredIndexExceptions {
		out[name] = reason
	}
	return out
}

const deferredLeadBytes = 72

// deferredIndex is one line naming the indexed tools the provider cannot see,
// each with the first sentence of its own description. It reads the registry,
// so it cannot promise a tool the session does not have, and it is the same
// bytes for the same registry.
func deferredIndex(reg *tool.Registry) string {
	if reg == nil {
		return ""
	}
	var rows []string
	hasFetch := false
	for _, name := range deferredIndexTools {
		t, ok := reg.Get(name)
		if !ok || reg.ProviderVisible(name) {
			continue
		}
		if name == "web_fetch" {
			hasFetch = true
		}
		row := "tool:" + name
		description, _, _ := strings.Cut(t.Description(), " (")
		if lead := boundedLead(description, deferredLeadBytes); lead != "" {
			row += " (" + lead + ")"
		}
		rows = append(rows, row)
	}
	if len(rows) == 0 {
		return ""
	}
	out := " Deferred tools, called by id: " + strings.Join(rows, "; ") + "."
	if hasFetch {
		out += " Read JSON or static text with tool:web_fetch; open a browser only for pages that need rendering, clicks or a login."
	}
	return out
}

func (t *UseCapabilityTool) Description() string {
	if t == nil {
		return useCapabilityBase
	}
	return useCapabilityBase + deferredIndex(t.registry)
}

const useCapabilityBase = "Search and call deferred tools, skills, and MCP through stable IDs such as tool:grep, skill:review, task:subagent, and mcp-tool:server/tool. Before saying a tool, network, or integration is unavailable, search by natural-language goal; results include ranked IDs and available schemas. list enumerates the catalog, inspect loads one definition, call invokes it, and decline records why a preferred capability is skipped. Parallel delegation rides the direct spawn_agents tool; task:subagent reaches the same runner through this proxy. Calls retain all permission, sandbox, and execution checks."
