package delegation

import (
	"context"
	"slices"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/agent"
)

// searchToolRegistry is a parent registry that holds the search tools but
// keeps them off its own provider surface, the way the boot preset does.
func searchToolRegistry() *tool.Registry {
	reg := tool.NewRegistry()
	reg.Add(fakeTool{name: "read_file", readOnly: true})
	reg.Add(fakeTool{name: "write_file"})
	reg.Add(fakeTool{name: "bash"})
	reg.Add(fakeTool{name: "grep", readOnly: true})
	reg.Add(fakeTool{name: "glob", readOnly: true})
	reg.Add(fakeTool{name: "ls", readOnly: true})
	reg.Add(fakeTool{name: "use_capability"})
	reg.SetProviderVisibleTools([]string{"read_file", "write_file", "bash", "use_capability"})
	return reg
}

func searchToolRunner(t *testing.T, reg *tool.Registry, prov *scriptedProvider) *Runner {
	t.Helper()
	return NewRunner(RunnerOptions{
		Registry:      reg,
		Provider:      prov,
		Store:         NewSubagentStore(testenv.TempDir(t)),
		WorkspaceRoot: testenv.TempDir(t),
		MaxDepth:      1,
		RunOptions: func(context.Context, int, *provider.Pricing, int, int) agent.Options {
			return agent.Options{MaxSteps: 4}
		},
	})
}

func childToolNames(req provider.Request) []string {
	out := make([]string, 0, len(req.Tools))
	for _, s := range req.Tools {
		out = append(out, s.Name)
	}
	return out
}

// The child searches for itself: the parent's own surface keeps grep, glob
// and ls behind use_capability, so a child that cannot search has to shell
// out for every lookup.
func TestTheChildSeesTheSearchTools(t *testing.T) {
	reg := searchToolRegistry()
	prov := &scriptedProvider{answers: []string{"an answer"}}
	runner := searchToolRunner(t, reg, prov)
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	if _, err := runner.Run(ctx, RunSpec{Task: "find the callers"}); err != nil {
		t.Fatalf("run: %v", err)
	}
	got := childToolNames(prov.requestAt(0))
	for _, name := range []string{"grep", "glob", "ls"} {
		if !slices.Contains(got, name) {
			t.Fatalf("the child's tools %v carry no %s", got, name)
		}
	}
}

// The narrowing the parent asked for still holds: the search tools join the
// child's surface, and the rest of the allowlist is untouched.
func TestTheChildKeepsTheAllowlistTheParentAskedFor(t *testing.T) {
	reg := searchToolRegistry()
	prov := &scriptedProvider{answers: []string{"an answer"}}
	runner := searchToolRunner(t, reg, prov)
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	if _, err := runner.Run(ctx, RunSpec{Task: "read one file", Tools: []string{"read_file"}}); err != nil {
		t.Fatalf("run: %v", err)
	}
	got := childToolNames(prov.requestAt(0))
	if slices.Contains(got, "write_file") || slices.Contains(got, "bash") {
		t.Fatalf("the child's tools %v carry a tool the allowlist left out", got)
	}
	for _, name := range []string{"read_file", "grep", "glob", "ls"} {
		if !slices.Contains(got, name) {
			t.Fatalf("the child's tools %v carry no %s", got, name)
		}
	}
}

// The parent's own surface is the parent's: the search tools stay hidden from
// it, and a child run leaves the parent's provider surface as it was.
func TestTheParentKeepsTheSearchToolsHidden(t *testing.T) {
	reg := searchToolRegistry()
	before := providerVisibleNames(reg)
	prov := &scriptedProvider{answers: []string{"an answer"}}
	runner := searchToolRunner(t, reg, prov)
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	if _, err := runner.Run(ctx, RunSpec{Task: "find the callers"}); err != nil {
		t.Fatalf("run: %v", err)
	}
	for _, name := range []string{"grep", "glob", "ls"} {
		if reg.ProviderVisible(name) {
			t.Fatalf("%s became visible to the parent", name)
		}
	}
	if after := providerVisibleNames(reg); !slices.Equal(before, after) {
		t.Fatalf("the parent's provider surface moved: %v -> %v", before, after)
	}
}

// The proxy is three hops away and its description is long: the child gets
// the tools themselves, not the proxy that reaches them.
func TestTheChildHasNoUseCapability(t *testing.T) {
	reg := searchToolRegistry()
	prov := &scriptedProvider{answers: []string{"an answer"}}
	runner := searchToolRunner(t, reg, prov)
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	if _, err := runner.Run(ctx, RunSpec{Task: "find the callers"}); err != nil {
		t.Fatalf("run: %v", err)
	}
	if got := childToolNames(prov.requestAt(0)); slices.Contains(got, "use_capability") {
		t.Fatalf("the child's tools %v carry the capability proxy", got)
	}
}

// The search tools and the shell disagree about the ignored paths, so the
// child is told which of the two answers to believe.
func TestTheChildPromptStatesTheSearchScope(t *testing.T) {
	reg := searchToolRegistry()
	prov := &scriptedProvider{answers: []string{"an answer"}}
	runner := searchToolRunner(t, reg, prov)
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	if _, err := runner.Run(ctx, RunSpec{Task: "find the callers"}); err != nil {
		t.Fatalf("run: %v", err)
	}
	system := systemText(prov.requestAt(0))
	if !strings.Contains(system, "ignore rules") {
		t.Fatalf("the child's system prompt does not state the search scope: %q", system)
	}
}

// A read-only child searches too: plan mode takes the read from the write
// away, not the ability to look around.
func TestTheReadOnlyChildSeesTheSearchTools(t *testing.T) {
	reg := searchToolRegistry()
	prov := &scriptedProvider{answers: []string{"an answer"}}
	runner := searchToolRunner(t, reg, prov)
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	if _, err := runner.Run(ctx, RunSpec{Task: "find the callers", ReadOnly: true}); err != nil {
		t.Fatalf("run: %v", err)
	}
	got := childToolNames(prov.requestAt(0))
	for _, name := range []string{"grep", "glob", "ls"} {
		if !slices.Contains(got, name) {
			t.Fatalf("the read-only child's tools %v carry no %s", got, name)
		}
	}
	if slices.Contains(got, "write_file") {
		t.Fatalf("the read-only child's tools %v carry a writer", got)
	}
}

// The scope note is written once: a prompt that repeats it reads as two
// different rules.
func TestTheSearchScopeNoteIsWrittenOnce(t *testing.T) {
	reg := searchToolRegistry()
	prov := &scriptedProvider{answers: []string{"an answer"}}
	runner := searchToolRunner(t, reg, prov)
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	if _, err := runner.Run(ctx, RunSpec{Task: "find the callers"}); err != nil {
		t.Fatalf("run: %v", err)
	}
	if n := strings.Count(systemText(prov.requestAt(0)), "ignore rules"); n != 1 {
		t.Fatalf("the child's prompt states the search scope %d times, want 1", n)
	}
}

func providerVisibleNames(reg *tool.Registry) []string {
	var out []string
	for _, name := range reg.Names() {
		if reg.ProviderVisible(name) {
			out = append(out, name)
		}
	}
	return out
}

func systemText(req provider.Request) string {
	var b strings.Builder
	for _, m := range req.Messages {
		if m.Role == provider.RoleSystem {
			b.WriteString(m.Content)
			b.WriteString("\n")
		}
	}
	return b.String()
}
