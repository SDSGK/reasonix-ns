package control

import (
	"context"
	"errors"
	"sync"
	"testing"
)

// steerFirstRunner records whether a correction went to the live child (Steer)
// or opened a fresh round (Continue), so a test can tell the two paths apart.
// Queued messages are dispatched on a background goroutine while the test
// polls these counters, so every access is guarded.
type steerFirstRunner struct {
	mu        sync.Mutex
	steerOK   bool
	steerGot  []string
	continueN int
	err       error
}

func (r *steerFirstRunner) Steer(ref, text string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.steerGot = append(r.steerGot, ref+":"+text)
	return r.steerOK
}

func (r *steerFirstRunner) Continue(ctx context.Context, ref, task string) (SubagentTurn, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.continueN++
	if r.err != nil {
		return SubagentTurn{}, r.err
	}
	return SubagentTurn{Ref: ref, Answer: "new round"}, nil
}

// calls returns a consistent copy of what the runner has seen so far.
func (r *steerFirstRunner) calls() (steered []string, continued int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.steerGot...), r.continueN
}

// An idle session can correct a sub-agent that is still working: the message
// goes to the live child, not to a second round over the same transcript.
func TestSubagentContinueSteersARunningChildBeforeOpeningANewRound(t *testing.T) {
	runner := &steerFirstRunner{steerOK: true}
	ctrl := newChatController(t, runner)
	got, err := ctrl.SubagentContinue(context.Background(), "sa_1", "fix the test")
	if err != nil {
		t.Fatalf("continue: %v", err)
	}
	steered, continued := runner.calls()
	if len(steered) != 1 || steered[0] != "sa_1:fix the test" {
		t.Fatalf("steer calls = %v, want the live child corrected", steered)
	}
	if continued != 0 {
		t.Fatalf("a steered message opened %d new rounds, want none", continued)
	}
	if got.Ref != "sa_1" {
		t.Fatalf("turn = %+v, want the ref of the child that was steered", got)
	}
}

// When no child is live to take the guidance (the run has finished), the
// message opens another round on that run's transcript.
func TestSubagentContinueOpensANewRoundWhenNoChildIsLive(t *testing.T) {
	runner := &steerFirstRunner{steerOK: false}
	ctrl := newChatController(t, runner)
	got, err := ctrl.SubagentContinue(context.Background(), "sa_1", "one more thing")
	if err != nil {
		t.Fatalf("continue: %v", err)
	}
	_, continued := runner.calls()
	if continued != 1 {
		t.Fatalf("new rounds = %d, want 1", continued)
	}
	if got.Answer != "new round" {
		t.Fatalf("turn = %+v, want the answer from the new round", got)
	}
}

// A queued message reaches a still-running child as guidance on dispatch,
// not as a second round. 27.7 G-2.
func TestQueuedSubagentMessageSteersAChildThatIsStillRunning(t *testing.T) {
	runner := &steerFirstRunner{steerOK: true, err: errors.New("a second round would fail")}
	ctrl := newQueueController(t, runner, nil)
	holdTheSession(ctrl)
	if _, err := ctrl.SubagentContinue(context.Background(), "sa_1", "keep going"); err != nil {
		t.Fatalf("queue: %v", err)
	}
	releaseTheSession(ctrl)
	ctrl.maybeDispatchInbox()
	waitFor(t, "the queued message to steer the child", func() bool {
		steered, _ := runner.calls()
		return len(steered) == 1
	})
	_, continued := runner.calls()
	if continued != 0 {
		t.Fatalf("a steered queued message opened %d new rounds, want none", continued)
	}
}
