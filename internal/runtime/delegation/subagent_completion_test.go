package delegation

import (
	"context"
	"errors"
	"sync"
	"testing"

	"reasonix/internal/runtime/agent"
)

type recordingObserver struct {
	mu     sync.Mutex
	events []RunFinished
}

func (o *recordingObserver) OnSubagentFinished(ev RunFinished) {
	o.mu.Lock()
	o.events = append(o.events, ev)
	o.mu.Unlock()
}

func (o *recordingObserver) snapshot() []RunFinished {
	o.mu.Lock()
	defer o.mu.Unlock()
	return append([]RunFinished(nil), o.events...)
}

func testFinishedRun(t *testing.T) *StartedRun {
	t.Helper()
	return &StartedRun{
		spec: RunSpec{Title: "fix the race"},
		run:  &SubagentRun{Ref: "sa_test"},
		ctx:  agent.WithParentSession(context.Background(), "parent-session"),
	}
}

// A terminal background run tells its observer, with the parent session the
// run was spawned under so the host wakes the right conversation.
func TestFinishedRunNotifiesObserver(t *testing.T) {
	runner := &Runner{}
	observer := &recordingObserver{}
	runner.SetCompletionObserver(observer)

	runner.observeCompletion(testFinishedRun(t), nil, context.Background())

	events := observer.snapshot()
	if len(events) != 1 {
		t.Fatalf("observer saw %d events, want 1", len(events))
	}
	ev := events[0]
	if ev.Ref != "sa_test" || ev.Title != "fix the race" || ev.ParentSession != "parent-session" {
		t.Errorf("event = %+v, want ref/title/parent carried", ev)
	}
	if ev.Status != RunCompleted {
		t.Errorf("status = %v, want completed", ev.Status)
	}
}

// Failure and cancellation are reported too: a run that died still owes the
// parent a word, otherwise the conversation sits waiting on work that is over.
func TestFinishedStatuses(t *testing.T) {
	cases := []struct {
		name   string
		err    error
		ctx    func() context.Context
		status RunState
	}{
		{"failed", errors.New("boom"), context.Background, RunFailed},
		{"cancelled", errors.New("stopped"), func() context.Context {
			ctx, cancel := context.WithCancel(context.Background())
			cancel()
			return ctx
		}, RunCancelled},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			runner := &Runner{}
			observer := &recordingObserver{}
			runner.SetCompletionObserver(observer)
			run := testFinishedRun(t)
			run.ctx = agent.WithParentSession(tc.ctx(), "parent-session")

			runner.observeCompletion(run, tc.err, tc.ctx())

			events := observer.snapshot()
			if len(events) != 1 || events[0].Status != tc.status {
				t.Errorf("events = %+v, want one %v", events, tc.status)
			}
		})
	}
}

// A run with no observer — the store-only case — must not panic: the outcome
// is already durable, so no host is a valid configuration.
func TestFinishedRunWithoutObserverIsSafe(t *testing.T) {
	runner := &Runner{}
	runner.observeCompletion(testFinishedRun(t), nil, context.Background())
}

// Replacing the observer (runtime switch) is atomic: the latest one gets the
// next event and the old one is not told.
func TestObserverHandOff(t *testing.T) {
	runner := &Runner{}
	old, current := &recordingObserver{}, &recordingObserver{}
	runner.SetCompletionObserver(old)
	runner.SetCompletionObserver(current)

	runner.observeCompletion(testFinishedRun(t), nil, context.Background())

	if len(old.snapshot()) != 0 {
		t.Error("the replaced observer was told about a finished run")
	}
	if len(current.snapshot()) != 1 {
		t.Error("the current observer was not told about a finished run")
	}
}
