package delegation

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/agent"
)

// A run that is still working has no answer, and the old reader said so —
// which left the model with nothing but a refusal to act on. A wait turns that
// refusal into the answer: one call, ending with the answer instead of with
// the same refusal again.
func TestReadingARunningSubagentWaitsForItsAnswer(t *testing.T) {
	workspace := testenv.TempDir(t)
	store := NewSubagentStore(testenv.TempDir(t))
	run, err := store.PrepareFresh(SubagentSpec{ExecutionID: "exec-wait",
		Kind:          "task",
		Name:          "task",
		WorkspaceRoot: workspace,
		ParentSession: "parent-session",
		SystemPrompt:  "sys",
		Registry:      tool.NewRegistry(),
	})
	if err != nil {
		t.Fatalf("PrepareFresh: %v", err)
	}
	if err := store.MarkRunning(run); err != nil {
		t.Fatalf("MarkRunning: %v", err)
	}
	run.Session.Add(provider.Message{Role: provider.RoleUser, Content: "research"})
	run.Session.Add(provider.Message{Role: provider.RoleAssistant, Content: "the answer"})

	// The run finishes on its own, as a background run does.
	go func() {
		time.Sleep(80 * time.Millisecond)
		_ = store.SaveCompleted(run)
		run.Release()
	}()

	reader := &SubagentResultTool{store: store, workspaceRoot: workspace}
	ctx := agent.WithParentSession(context.Background(), "parent-session")
	out, err := reader.Execute(ctx, json.RawMessage(`{"ref":"`+run.Ref+`","wait_seconds":10}`))
	if err != nil {
		t.Fatalf("waiting read: %v", err)
	}
	if !strings.Contains(out, "the answer") {
		t.Fatalf("the waited read did not return the answer:\n%s", out)
	}
}

// A wait that reaches its ceiling says the run is still going, and says so in
// a way that keeps the model from reading it again in a loop.
func TestAWaitThatRunsOutSaysTheRunIsStillGoing(t *testing.T) {
	workspace := testenv.TempDir(t)
	store := NewSubagentStore(testenv.TempDir(t))
	run, err := store.PrepareFresh(SubagentSpec{ExecutionID: "exec-timeout",
		Kind:          "task",
		Name:          "task",
		WorkspaceRoot: workspace,
		ParentSession: "parent-session",
		SystemPrompt:  "sys",
		Registry:      tool.NewRegistry(),
	})
	if err != nil {
		t.Fatalf("PrepareFresh: %v", err)
	}
	if err := store.MarkRunning(run); err != nil {
		t.Fatalf("MarkRunning: %v", err)
	}
	defer run.Release()

	reader := &SubagentResultTool{store: store, workspaceRoot: workspace}
	ctx := agent.WithParentSession(context.Background(), "parent-session")
	_, err = reader.Execute(ctx, json.RawMessage(`{"ref":"`+run.Ref+`","wait_seconds":1}`))
	if err == nil {
		t.Fatal("a wait that ran out reported an answer")
	}
	if !strings.Contains(err.Error(), "still running") {
		t.Fatalf("err = %v, want it to say the run is still running", err)
	}
}

// The reader without a wait still refuses a running run: a caller that only
// wants the answer that is already there is not made to wait for one.
func TestReadingARunningSubagentWithoutAWaitStillRefuses(t *testing.T) {
	workspace := testenv.TempDir(t)
	store := NewSubagentStore(testenv.TempDir(t))
	run, err := store.PrepareFresh(SubagentSpec{ExecutionID: "exec-nowait",
		Kind:          "task",
		Name:          "task",
		WorkspaceRoot: workspace,
		ParentSession: "parent-session",
		SystemPrompt:  "sys",
		Registry:      tool.NewRegistry(),
	})
	if err != nil {
		t.Fatalf("PrepareFresh: %v", err)
	}
	if err := store.MarkRunning(run); err != nil {
		t.Fatalf("MarkRunning: %v", err)
	}
	defer run.Release()

	reader := &SubagentResultTool{store: store, workspaceRoot: workspace}
	ctx := agent.WithParentSession(context.Background(), "parent-session")
	_, err = reader.Execute(ctx, json.RawMessage(`{"ref":"`+run.Ref+`"}`))
	if err == nil || !strings.Contains(err.Error(), "still running") {
		t.Fatalf("err = %v, want the refusal that names the run as still running", err)
	}
}

// The terminal write marks a run completed and wakes its waiter before the
// writer releases the process-local ref lock. A reader woken in that window
// must wait for the writer to step aside instead of being told the finished
// run is "already running". This reproduces that window deterministically.
func TestWaitingReaderToleratesWriterStillHoldingTheRefLock(t *testing.T) {
	workspace := testenv.TempDir(t)
	store := NewSubagentStore(testenv.TempDir(t))
	run, err := store.PrepareFresh(SubagentSpec{ExecutionID: "exec-lock-window",
		Kind:          "task",
		Name:          "task",
		WorkspaceRoot: workspace,
		ParentSession: "parent-session",
		SystemPrompt:  "sys",
		Registry:      tool.NewRegistry(),
	})
	if err != nil {
		t.Fatalf("PrepareFresh: %v", err)
	}
	run.Session.Add(provider.Message{Role: provider.RoleUser, Content: "research"})
	run.Session.Add(provider.Message{Role: provider.RoleAssistant, Content: "the locked answer"})

	// MarkRunning takes the ref lock; SaveCompleted flips the record to
	// completed while that lock is still held (as the real writer does).
	if err := store.MarkRunning(run); err != nil {
		t.Fatalf("MarkRunning: %v", err)
	}
	if err := store.SaveCompleted(run); err != nil {
		run.Release()
		t.Fatalf("SaveCompleted: %v", err)
	}
	// The writer releases a little later — exactly the window that made the
	// CI reader fail with ErrSubagentBusy.
	released := make(chan struct{})
	go func() {
		time.Sleep(20 * time.Millisecond)
		run.Release()
		close(released)
	}()
	defer func() { <-released }()

	reader := &SubagentResultTool{store: store, workspaceRoot: workspace}
	ctx := agent.WithParentSession(context.Background(), "parent-session")
	out, err := reader.Execute(ctx, json.RawMessage(`{"ref":"`+run.Ref+`","wait_seconds":2}`))
	if err != nil {
		t.Fatalf("waiting read raced the writer's ref lock: %v", err)
	}
	if !strings.Contains(out, "the locked answer") {
		t.Fatalf("the waited read did not return the answer:\n%s", out)
	}
}
