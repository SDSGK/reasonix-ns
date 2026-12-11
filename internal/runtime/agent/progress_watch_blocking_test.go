package agent

import (
	"context"
	"testing"

	"reasonix/internal/contract/event"
	"reasonix/internal/safety/evidence"
)

// settleBlockingRound records one round into the ledger and settles it with
// the watch config handed in. It returns the stall report the sink saw, if any.
func settleBlockingRound(t *testing.T, cfg ProgressWatch, promptAtEffect, latestPrompt int, rec evidence.Receipt) (event.ProgressWatch, bool) {
	t.Helper()
	sink := &recordSink{}
	a := New(nil, nil, nil, Options{ContextWindow: 1000, ProgressWatch: cfg}, sink)
	a.task.ledger = evidence.NewLedger()
	state := &turnRuntime{}
	state.watch.promptAtEffect = promptAtEffect
	state.budget.latestPromptTokens = latestPrompt

	mark := a.markProgressRound()
	a.task.ledger.Record(rec)
	if err := a.settleProgressRound(context.Background(), state, mark); err != nil {
		t.Fatalf("settleProgressRound: %v", err)
	}
	reports := progressReports(sink)
	if len(reports) == 0 {
		return event.ProgressWatch{}, false
	}
	return reports[len(reports)-1], true
}

// A genuine blocking wait clears the idle-round streak: the model is waiting
// for work it started, not spinning. The round limit must not trip on it.
func TestBlockingWaitDoesNotCountAsIdleRound(t *testing.T) {
	wait := evidence.Receipt{ToolName: "wait", Success: true, Read: true, Waiting: true}
	state := &turnRuntime{}
	cfg := ProgressWatch{Rounds: 1}
	sink := &recordSink{}
	a := New(nil, nil, nil, Options{ContextWindow: 1000, ProgressWatch: cfg}, sink)
	a.task.ledger = evidence.NewLedger()
	mark := a.markProgressRound()
	a.task.ledger.Record(wait)
	if err := a.settleProgressRound(context.Background(), state, mark); err != nil {
		t.Fatalf("settleProgressRound: %v", err)
	}
	if state.watch.idle != 0 {
		t.Fatalf("idle = %d, want 0 after a blocking wait", state.watch.idle)
	}
	if len(progressReports(sink)) > 0 {
		t.Fatal("a blocking wait was reported as a stalled round")
	}
}

// A non-blocking wait does not clear the streak; spamming it stays idle.
func TestNonBlockingWaitStillCountsAsIdleRound(t *testing.T) {
	wait := evidence.Receipt{ToolName: "wait", Success: true, Read: true, Waiting: false}
	cfg := ProgressWatch{Rounds: 1}
	sink := &recordSink{}
	a := New(nil, nil, nil, Options{ContextWindow: 1000, ProgressWatch: cfg}, sink)
	a.task.ledger = evidence.NewLedger()
	mark := a.markProgressRound()
	a.task.ledger.Record(wait)
	_ = a.settleProgressRound(context.Background(), &turnRuntime{}, mark)
	if got := len(progressReports(sink)); got == 0 {
		t.Fatal("a non-blocking wait did not count as an idle round")
	}
}

// The exemption is rounds only, not the token axis: a wait that added new
// input past the limit still trips the token backstop. This is why Waiting is
// not folded into RoundHadEffect (which would reset promptAtEffect).
func TestBlockingWaitStillTripsTokenBackstop(t *testing.T) {
	wait := evidence.Receipt{ToolName: "wait", Success: true, Read: true, Waiting: true}
	// promptAtEffect stays at 0; this round adds 3000 new input > 1000*2.
	report, stalled := settleBlockingRound(t, ProgressWatch{TokenMultiple: 2}, 0, 3000, wait)
	if !stalled || !report.Stalled || report.Cause != event.ProgressWatchCauseTokens {
		t.Fatalf("a blocking wait did not trip the token backstop: report=%+v stalled=%v", report, stalled)
	}
}
