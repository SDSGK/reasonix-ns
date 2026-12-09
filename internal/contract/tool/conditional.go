package tool

import (
	"maps"
	"slices"
)

// conditionals are the tools a build declares but does not always ship: a
// sub-registry, a configured backend, a host feature's own tool. The map is
// process-global like the built-in set, and the init() of the declaring
// package fills it.
var conditionals = map[string]Tool{}

// RegisterConditional declares a tool that exists only where assembly adds it
// (a sub-registry, a configured backend), so a name that is not in the registry
// at one moment is still a real tool. Intended for init().
func RegisterConditional(t Tool) { conditionals[t.Name()] = t }

// ConditionalTools returns the tools declared by RegisterConditional, sorted by
// name. A conditional tool exists only where assembly adds it, so a check that
// must cover every built-in has to ask for these too.
func ConditionalTools() []Tool {
	names := slices.Sorted(maps.Keys(conditionals))
	out := make([]Tool, 0, len(names))
	for _, n := range names {
		out = append(out, conditionals[n])
	}
	return out
}

// ConditionalNames returns the names declared by RegisterConditional, sorted.
func ConditionalNames() []string {
	tools := ConditionalTools()
	out := make([]string, 0, len(tools))
	for _, t := range tools {
		out = append(out, t.Name())
	}
	return out
}
