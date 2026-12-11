package control

import (
	"errors"
	"strings"
	"testing"
	"time"

	"reasonix/internal/runtime/delegation"
)

func finishedEvent(ref, parent string, status delegation.RunState) delegation.RunFinished {
	return delegation.RunFinished{
		Ref: ref, Title: "fix the race", Status: status, ParentSession: parent,
	}
}

// An idle session is woken by a finished sub-agent: the report reaches the
// next turn without the user having to say anything.
func TestSubagentCompletionWakesIdleSession(t *testing.T) {
	c, runner, _ := newInboxDispatchController(t)
	c.OnSubagentFinished(finishedEvent("sa_1", c.parentSessionID(), delegation.RunCompleted))

	got := waitForInboxDispatch(t, runner)
	if !strings.Contains(got, "sa_1") || !strings.Contains(got, "<background-subagents>") {
		t.Fatalf("dispatched turn = %q, want the background-subagents block naming sa_1", got)
	}
	// (b) semantics: a report, not an instruction to continue.
	if strings.Contains(strings.ToLower(got), "then continue") {
		t.Errorf("the report told the model to continue: %q", got)
	}
}

// A failed run is reported too — a run that died still owes the parent a word.
func TestSubagentFailureIsReported(t *testing.T) {
	c, runner, _ := newInboxDispatchController(t)
	c.OnSubagentFinished(finishedEvent("sa_fail", c.parentSessionID(), delegation.RunFailed))

	got := waitForInboxDispatch(t, runner)
	if !strings.Contains(got, "sa_fail") || !strings.Contains(got, "failed") {
		t.Fatalf("dispatched turn = %q, want the failed sub-agent report", got)
	}
}

// The report is host-authored under its own source: a stuck background-job
// continuation must not swallow later sub-agent finishes.
func TestSubagentReportUsesItsOwnSource(t *testing.T) {
	c, _, _ := newInboxDispatchController(t)
	c.OnSubagentFinished(finishedEvent("sa_src", c.parentSessionID(), delegation.RunCompleted))

	st, err := c.ensureInbox()
	if err != nil {
		t.Fatal(err)
	}
	items := st.Snapshot().Items
	if len(items) != 1 {
		t.Fatalf("queue has %d items, want 1", len(items))
	}
	if items[0].Source != hostSubagentSource {
		t.Errorf("source = %q, want %q", items[0].Source, hostSubagentSource)
	}
	if items[0].Source == hostContinuationSource {
		t.Error("a sub-agent report borrowed the background-job source")
	}
}

// A run owned by another session keeps its report to itself: waking this
// session about work that belongs elsewhere would leak cross-window state.
func TestSubagentReportFromAnotherSessionIsIgnored(t *testing.T) {
	c, runner, _ := newInboxDispatchController(t)
	c.OnSubagentFinished(finishedEvent("sa_other", "some-other-session", delegation.RunCompleted))

	select {
	case got := <-runner.inputs:
		t.Fatalf("the wrong session was woken with %q", got)
	case <-time.After(120 * time.Millisecond):
	}
}

// Several runs finishing together fold into one notification rather than one
// turn each: the queue keeps one pending report and appends the new facts.
func TestConcurrentSubagentFinishesFoldIntoOneReport(t *testing.T) {
	c, runner, _ := newInboxDispatchController(t)
	held := make(chan struct{}, 1)
	c.inbox.mu.Lock()
	c.inbox.beforeDispatchSubmit = func(string) error {
		select {
		case held <- struct{}{}:
		default:
		}
		return errors.New("held for inspection")
	}
	c.inbox.scheduleDispatchRetry = func(time.Duration, func()) {}
	c.inbox.mu.Unlock()

	c.OnSubagentFinished(finishedEvent("sa_a", c.parentSessionID(), delegation.RunCompleted))
	<-held
	c.OnSubagentFinished(finishedEvent("sa_b", c.parentSessionID(), delegation.RunCompleted))

	st, err := c.ensureInbox()
	if err != nil {
		t.Fatal(err)
	}
	items := st.Snapshot().Items
	if len(items) != 1 {
		t.Fatalf("queue has %d items after two finishes, want 1", len(items))
	}
	select {
	case <-runner.inputs:
		t.Fatal("a second turn was opened for the folded report")
	default:
	}
}
