package control

import (
	"context"
	"errors"
	"testing"
)

// steerFirstRunner records whether a correction went to the live child (Steer)
// or opened a fresh round (Continue), so a test can tell the two paths apart.
type steerFirstRunner struct {
	steerOK   bool
	steerGot  []string
	continueN int
	err       error
}

func (r *steerFirstRunner) Steer(ref, text string) bool {
	r.steerGot = append(r.steerGot, ref+":"+text)
	return r.steerOK
}

func (r *steerFirstRunner) Continue(ctx context.Context, ref, task string) (SubagentTurn, error) {
	r.continueN++
	if r.err != nil {
		return SubagentTurn{}, r.err
	}
	return SubagentTurn{Ref: ref, Answer: "new round"}, nil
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
	if len(runner.steerGot) != 1 || runner.steerGot[0] != "sa_1:fix the test" {
		t.Fatalf("steer calls = %v, want the live child corrected", runner.steerGot)
	}
	if runner.continueN != 0 {
		t.Fatalf("a steered message opened %d new rounds, want none", runner.continueN)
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
	if runner.continueN != 1 {
		t.Fatalf("new rounds = %d, want 1", runner.continueN)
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
	waitFor(t, "the queued message to steer the child", func() bool { return len(runner.steerGot) == 1 })
	if runner.continueN != 0 {
		t.Fatalf("a steered queued message opened %d new rounds, want none", runner.continueN)
	}
}
