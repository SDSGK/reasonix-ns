package delegation

import (
	"context"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/agent"
)

// The task the parent handed over is kept beside the record, word for word.
// A reader of the run's panel sees the work the run was given, not the words
// the person used to ask for it.
func TestRunKeepsTheTaskItWasGiven(t *testing.T) {
	store := NewSubagentStore(testenv.TempDir(t))
	prov := &scriptedProvider{answers: []string{"an answer"}}
	runner := NewRunner(RunnerOptions{
		Registry:      testToolRegistry(),
		Provider:      prov,
		Store:         store,
		WorkspaceRoot: testenv.TempDir(t),
		MaxDepth:      1,
		RunOptions: func(context.Context, int, *provider.Pricing, int, int) agent.Options {
			return agent.Options{MaxSteps: 4}
		},
	})
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	const task = "看一遍这个仓库，把每一处改动按行数排出来，说清哪一处最该先动。"
	out, err := runner.Run(ctx, RunSpec{Task: task, Tools: []string{"read_file"}})
	if err != nil {
		t.Fatalf("run: %v", err)
	}
	info, err := store.Describe(out.Ref, "parent-session", runner.WorkspaceRoot)
	if err != nil {
		t.Fatalf("describe: %v", err)
	}
	if info.Task != task {
		t.Fatalf("the record kept the task %q, want %q", info.Task, task)
	}
}

// A continuation is a later round on the same transcript: the task the first
// round was given is still the task, and the later round does not replace it.
func TestContinuationKeepsTheFirstTasksText(t *testing.T) {
	store := NewSubagentStore(testenv.TempDir(t))
	prov := &scriptedProvider{answers: []string{"first answer", "second answer"}}
	runner := NewRunner(RunnerOptions{
		Registry:      testToolRegistry(),
		Provider:      prov,
		Store:         store,
		WorkspaceRoot: testenv.TempDir(t),
		MaxDepth:      1,
		RunOptions: func(context.Context, int, *provider.Pricing, int, int) agent.Options {
			return agent.Options{MaxSteps: 4}
		},
	})
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	const first = "the first round's task, word for word"
	out, err := runner.Run(ctx, RunSpec{Task: first, Tools: []string{"read_file"}})
	if err != nil {
		t.Fatalf("first round: %v", err)
	}
	// A finished run cannot be continued: it is put back to work first.
	markRunning(t, store, out.Ref)
	if _, err := runner.Run(ctx, RunSpec{Task: "a later round's task", Tools: []string{"read_file"}, Ref: out.Ref}); err != nil {
		t.Fatalf("continuation: %v", err)
	}
	info, err := store.Describe(out.Ref, "parent-session", runner.WorkspaceRoot)
	if err != nil {
		t.Fatalf("describe: %v", err)
	}
	if info.Task != first {
		t.Fatalf("the record kept the task %q, want the first round's %q", info.Task, first)
	}
}

// The task the record keeps is the work itself: it carries no host block, so
// what a reader sees is the task and not the machinery around it.
func TestTheKeptTaskCarriesNoHostBlock(t *testing.T) {
	store := NewSubagentStore(testenv.TempDir(t))
	prov := &scriptedProvider{answers: []string{"an answer"}}
	runner := NewRunner(RunnerOptions{
		Registry:      testToolRegistry(),
		Provider:      prov,
		Store:         store,
		WorkspaceRoot: testenv.TempDir(t),
		MaxDepth:      1,
		RunOptions: func(context.Context, int, *provider.Pricing, int, int) agent.Options {
			return agent.Options{MaxSteps: 4}
		},
	})
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	const task = "改一处，然后说清为什么。"
	out, err := runner.Run(ctx, RunSpec{Task: task, Tools: []string{"read_file"}})
	if err != nil {
		t.Fatalf("run: %v", err)
	}
	info, err := store.Describe(out.Ref, "parent-session", runner.WorkspaceRoot)
	if err != nil {
		t.Fatalf("describe: %v", err)
	}
	for _, block := range []string{"<reasoning-language>", "<subagent-context", "<available-skills>"} {
		if strings.Contains(info.Task, block) {
			t.Fatalf("the kept task carries the host block %q: %q", block, info.Task)
		}
	}
}
