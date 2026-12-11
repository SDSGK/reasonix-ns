package control

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/runtime/delegation"
	"reasonix/internal/state/sessioninbox"
)

// queuedRunner answers a continuation and says what it was asked, so a test
// can wait for the round the queue opened.
type queuedRunner struct {
	asked chan [2]string
}

func (r *queuedRunner) Continue(ctx context.Context, ref, task string) (SubagentTurn, error) {
	r.asked <- [2]string{ref, task}
	return SubagentTurn{Ref: ref, Answer: "done"}, nil
}

// These queue tests drive the new-round path, so no live child takes the message.
func (r *queuedRunner) Steer(ref, text string) bool { return false }

// fakeSubagentReader reports the runs the session owns, so a test can say
// where a run stands without a delegation store.
type fakeSubagentReader struct {
	runs []delegation.RunInfo
}

func (f *fakeSubagentReader) Runs(parentSession, workspaceRoot string) ([]delegation.RunInfo, error) {
	return f.runs, nil
}

func (f *fakeSubagentReader) LiveRuns(parentSession, workspaceRoot string) ([]delegation.RunInfo, error) {
	return nil, nil
}

func (f *fakeSubagentReader) Transcript(ref, parentSession, workspaceRoot string, after, limit int) (delegation.RunTranscript, error) {
	return delegation.RunTranscript{}, nil
}

func newQueueController(t *testing.T, runner SubagentRunner, reader SubagentReader) *Controller {
	t.Helper()
	return New(Options{
		Sink:           event.Discard,
		SessionPath:    filepath.Join(testenv.TempDir(t), "session.jsonl"),
		SubagentRunner: runner,
		Subagents:      reader,
	})
}

// holdTheSession marks the controller as working on a turn, the way a running
// turn does.
func holdTheSession(c *Controller) {
	c.mu.Lock()
	c.gate.running = true
	c.mu.Unlock()
}

// releaseTheSession ends that turn.
func releaseTheSession(c *Controller) {
	c.mu.Lock()
	c.gate.running = false
	c.mu.Unlock()
}

// A message for a sub-agent run that arrives while the session is working is
// queued, the way an ordinary user message is: the turn that holds the
// session ends first, and the message waits for it.
func TestSubagentContinueQueuesTheMessageWhileTheSessionIsWorking(t *testing.T) {
	runner := &queuedRunner{asked: make(chan [2]string, 1)}
	ctrl := newQueueController(t, runner, nil)
	holdTheSession(ctrl)

	turn, err := ctrl.SubagentContinue(context.Background(), "sa_1", "keep going")
	if err != nil {
		t.Fatalf("continue: %v, want the message to be queued", err)
	}
	if !turn.Queued || turn.ItemID == "" {
		t.Fatalf("turn = %+v, want a queued message with an item id", turn)
	}
	select {
	case got := <-runner.asked:
		t.Fatalf("the runner was asked %q while the session was working", got)
	default:
	}
	snap := ctrl.InboxSnapshot()
	if len(snap.Items) != 1 {
		t.Fatalf("the queue holds %d items, want the one message", len(snap.Items))
	}
	if snap.Items[0].Intent != sessioninbox.IntentSubagentContinue {
		t.Fatalf("intent = %q, want %q", snap.Items[0].Intent, sessioninbox.IntentSubagentContinue)
	}
	meta, env, err := ctrl.ReadInboxItem(snap.Items[0].ID)
	if err != nil {
		t.Fatalf("read the queued message: %v", err)
	}
	if env.Extra[subagentRefKey] != "sa_1" {
		t.Fatalf("the queued message names %q, want the run it is for", env.Extra[subagentRefKey])
	}
	if meta.State != sessioninbox.StateQueued {
		t.Fatalf("state = %q, want %q", meta.State, sessioninbox.StateQueued)
	}
}

// The queued message runs when the turn that held the session ends: the
// dispatcher takes it out of the queue and opens the round of the run.
func TestTheQueuedSubagentMessageRunsWhenTheTurnEnds(t *testing.T) {
	runner := &queuedRunner{asked: make(chan [2]string, 1)}
	ctrl := newQueueController(t, runner, nil)
	holdTheSession(ctrl)
	if _, err := ctrl.SubagentContinue(context.Background(), "sa_1", "keep going"); err != nil {
		t.Fatalf("continue: %v", err)
	}
	releaseTheSession(ctrl)
	ctrl.maybeDispatchInbox()

	select {
	case got := <-runner.asked:
		if got[0] != "sa_1" || got[1] != "keep going" {
			t.Fatalf("the runner was asked %q with %q", got[0], got[1])
		}
	case <-time.After(testenv.Budget(t)):
		t.Fatal("the queued message never reached the sub-agent")
	}
	// The entry leaves the queue when the round it opened is durable.
	deadline := time.Now().Add(testenv.Budget(t))
	for {
		items := ctrl.InboxSnapshot().Items
		if len(items) == 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("the queue still holds %d items, want the message to be done", len(items))
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// A session that is not working runs the round at once: nothing is queued and
// the answer comes back from this call.
func TestSubagentContinueRunsAtOnceWhenTheSessionIsIdle(t *testing.T) {
	runner := &queuedRunner{asked: make(chan [2]string, 1)}
	ctrl := newQueueController(t, runner, nil)

	turn, err := ctrl.SubagentContinue(context.Background(), "sa_1", "keep going")
	if err != nil {
		t.Fatalf("continue: %v", err)
	}
	if turn.Queued {
		t.Fatalf("turn = %+v, want the round to have run", turn)
	}
	select {
	case got := <-runner.asked:
		if got[0] != "sa_1" || got[1] != "keep going" {
			t.Fatalf("the runner was asked %q with %q", got[0], got[1])
		}
	case <-time.After(testenv.Budget(t)):
		t.Fatal("the runner was never asked")
	}
	if items := ctrl.InboxSnapshot().Items; len(items) != 0 {
		t.Fatalf("the queue holds %d items, want none", len(items))
	}
}

// A run that has ended can be talked to again (27.7 G-3). While the session is
// working the message waits in the same queue as any other, and on dispatch
// the runner reopens the run for one more round.
func TestSubagentContinueQueuesAMessageForARunThatHasEnded(t *testing.T) {
	runner := &queuedRunner{asked: make(chan [2]string, 1)}
	reader := &fakeSubagentReader{runs: []delegation.RunInfo{{Ref: "sa_1", State: delegation.RunCompleted}}}
	ctrl := newQueueController(t, runner, reader)
	holdTheSession(ctrl)

	turn, err := ctrl.SubagentContinue(context.Background(), "sa_1", "keep going")
	if err != nil {
		t.Fatalf("continue: %v, want the message to be queued", err)
	}
	if !turn.Queued || turn.ItemID == "" {
		t.Fatalf("turn = %+v, want a queued message with an item id", turn)
	}
	snap := ctrl.InboxSnapshot()
	if len(snap.Items) != 1 || snap.Items[0].Intent != sessioninbox.IntentSubagentContinue {
		t.Fatalf("queue = %+v, want one subagent-continue item", snap.Items)
	}
	releaseTheSession(ctrl)
	ctrl.maybeDispatchInbox()
	select {
	case got := <-runner.asked:
		if got[0] != "sa_1" || got[1] != "keep going" {
			t.Fatalf("the runner was asked %q with %q", got[0], got[1])
		}
	case <-time.After(testenv.Budget(t)):
		t.Fatal("the queued message never reached the finished run")
	}
}

// A run this process is working on right now still takes the message: it is
// queued (27.7 G-2) and delivered to the live child at its tool boundary
// rather than refused as busy.
func TestSubagentContinueQueuesAMessageForARunningRun(t *testing.T) {
	runner := &queuedRunner{asked: make(chan [2]string, 1)}
	reader := &fakeSubagentReader{runs: []delegation.RunInfo{{Ref: "sa_1", State: delegation.RunRunning}}}
	ctrl := newQueueController(t, runner, reader)
	holdTheSession(ctrl)

	turn, err := ctrl.SubagentContinue(context.Background(), "sa_1", "keep going")
	if err != nil {
		t.Fatalf("continue: %v, want the message to be queued", err)
	}
	if !turn.Queued || turn.ItemID == "" {
		t.Fatalf("turn = %+v, want a queued message with an item id", turn)
	}
	if items := ctrl.InboxSnapshot().Items; len(items) != 1 {
		t.Fatalf("the queue holds %d items, want the one message", len(items))
	}
	releaseTheSession(ctrl)
	ctrl.maybeDispatchInbox()
	select {
	case got := <-runner.asked:
		if got[0] != "sa_1" || got[1] != "keep going" {
			t.Fatalf("the runner was asked %q with %q", got[0], got[1])
		}
	case <-time.After(testenv.Budget(t)):
		t.Fatal("the queued message never reached the running run")
	}
}
