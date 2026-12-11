package delegation

import (
	"context"
	"errors"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/state/sessionstore"
)

// markRunning puts a record back to work, so a test can ask what a
// continuation of a run that is still going does. A finished run can be
// continued too (27.7 G-3); this helper is for the cases that need a live
// record specifically.
func markRunning(t *testing.T, store *SubagentStore, ref string) {
	t.Helper()
	meta, err := store.LoadMeta(ref)
	if err != nil {
		t.Fatalf("load the record of %q: %v", ref, err)
	}
	meta.Status = sessionstore.SubagentRunning
	if err := store.saveMeta(meta); err != nil {
		t.Fatalf("save the record of %q: %v", ref, err)
	}
}

func continuationRunner(t *testing.T, store *SubagentStore, prov *scriptedProvider) *Runner {
	t.Helper()
	return NewRunner(RunnerOptions{
		Registry:      testToolRegistry(),
		Provider:      prov,
		Store:         store,
		WorkspaceRoot: testenv.TempDir(t),
		MaxDepth:      1,
		RunOptions: func(context.Context, int, *provider.Pricing, int, int) agent.Options {
			return agent.Options{MaxSteps: 4}
		},
	})
}

// A run that has ended can be talked to again: 27.7 G-3 opens a finished run
// for another round on the same transcript. The parent can correct it once it
// has read the first answer.
func TestAFinishedRunCanBeContinued(t *testing.T) {
	store := NewSubagentStore(testenv.TempDir(t))
	runner := continuationRunner(t, store, &scriptedProvider{answers: []string{"first answer", "second answer"}})
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	first, err := runner.Run(ctx, RunSpec{Task: "first task", Tools: []string{"read_file"}})
	if err != nil {
		t.Fatalf("first round: %v", err)
	}
	// The record really says completed: this is a continuation of a run that
	// ended, not one that was still working.
	meta, err := store.LoadMeta(first.Ref)
	if err != nil || meta.Status != sessionstore.SubagentCompleted {
		t.Fatalf("first run status = %q, want completed (err %v)", meta.Status, err)
	}
	second, err := runner.Run(ctx, RunSpec{Task: "one more thing", Ref: first.Ref})
	if err != nil {
		t.Fatalf("continuing a finished run: %v", err)
	}
	if second.Ref != first.Ref || second.Answer != "second answer" {
		t.Fatalf("continuation = %+v, want ref %q with the second answer", second, first.Ref)
	}
	if reopened, err := store.PrepareContinuation(first.Ref, "parent-session", runner.WorkspaceRoot); err != nil {
		t.Fatalf("reopening a finished run: %v", err)
	} else {
		reopened.Release()
	}
}

// The same opening for a run that failed or was interrupted: what ended is
// not only the round that answered, but the transcript is still there to add
// to, so a parent can send the child another turn.
func TestARunThatEndedWithoutAnAnswerCanBeContinued(t *testing.T) {
	for _, status := range []sessionstore.SubagentStatus{sessionstore.SubagentFailed, sessionstore.SubagentCancelled, sessionstore.SubagentInterrupted} {
		t.Run(string(status), func(t *testing.T) {
			store := NewSubagentStore(testenv.TempDir(t))
			runner := continuationRunner(t, store, &scriptedProvider{answers: []string{"first answer", "second answer"}})
			ctx := agent.WithParentSession(context.Background(), "parent-session")

			first, err := runner.Run(ctx, RunSpec{Task: "first task", Tools: []string{"read_file"}})
			if err != nil {
				t.Fatalf("first round: %v", err)
			}
			meta, err := store.LoadMeta(first.Ref)
			if err != nil {
				t.Fatalf("load the record: %v", err)
			}
			meta.Status = status
			if err := store.saveMeta(meta); err != nil {
				t.Fatalf("save the record: %v", err)
			}
			second, err := runner.Run(ctx, RunSpec{Task: "one more thing", Ref: first.Ref})
			if err != nil {
				t.Fatalf("continuing a %s run: %v", status, err)
			}
			if second.Ref != first.Ref || second.Answer != "second answer" {
				t.Fatalf("continuation = %+v, want ref %q with the second answer", second, first.Ref)
			}
		})
	}
}

// A run that is still working can be talked to: the same transcript, the same
// boundary, one more answer.
func TestARunningRunCanBeContinued(t *testing.T) {
	store := NewSubagentStore(testenv.TempDir(t))
	prov := &scriptedProvider{answers: []string{"first answer", "second answer"}}
	runner := continuationRunner(t, store, prov)
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	first, err := runner.Run(ctx, RunSpec{Task: "first task", Tools: []string{"read_file"}})
	if err != nil {
		t.Fatalf("first round: %v", err)
	}
	markRunning(t, store, first.Ref)
	second, err := runner.Run(ctx, RunSpec{Task: "follow up", Ref: first.Ref})
	if err != nil {
		t.Fatalf("second round: %v", err)
	}
	if second.Ref != first.Ref {
		t.Fatalf("the continuation wrote ref %q, want the run it continued (%q)", second.Ref, first.Ref)
	}
}

// A run this process is working on right now holds its own reference: a
// second round cannot open it.
func TestARunHeldByThisProcessIsBusy(t *testing.T) {
	store := NewSubagentStore(testenv.TempDir(t))
	runner := continuationRunner(t, store, &scriptedProvider{})
	ctx := agent.WithParentSession(context.Background(), "parent-session")

	first, err := runner.Run(ctx, RunSpec{Task: "first task", Tools: []string{"read_file"}})
	if err != nil {
		t.Fatalf("first round: %v", err)
	}
	markRunning(t, store, first.Ref)
	release, err := store.lock(first.Ref)
	if err != nil {
		t.Fatalf("hold the run: %v", err)
	}
	defer release()
	if _, err := store.PrepareContinuation(first.Ref, "parent-session", runner.WorkspaceRoot); !errors.Is(err, ErrSubagentBusy) {
		t.Fatalf("opening a held run: %v, want ErrSubagentBusy", err)
	}
}
