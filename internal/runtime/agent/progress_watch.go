package agent

import (
	"context"
	"fmt"

	"reasonix/internal/contract/event"
	"reasonix/internal/safety/evidence"
)

// ProgressWatch says when a run has stopped producing effects the host can
// observe. What it produces is said to the person watching; nothing reaches
// the model, no call is refused, and only Pause — the user's own setting — ends
// a run, through the same resumable stop a spent budget uses.
type ProgressWatch struct {
	Rounds        int  // idle tool rounds in a row before a stall; <=0 watches none
	TokenMultiple int  // input since the last effect reaching this many windows; <=0 is off
	Pause         bool // end the run resumably instead of only saying so
}

// PauseKindNoProgress is RunPauseInfo.Kind for a run the watch paused.
const PauseKindNoProgress = "no_progress"

// PauseKindPerseveration is RunPauseInfo.Kind for a run paused because the model
// was stuck repeating itself (a perseveration loop).
const PauseKindPerseveration = "perseveration"

// SetProgressWatch replaces the watch for the next round onward. A settings
// change reaches a running turn without a rebuild.
func (a *Agent) SetProgressWatch(w ProgressWatch) { a.progressWatch.Store(&w) }

func (a *Agent) progressWatchConfig() ProgressWatch {
	if w := a.progressWatch.Load(); w != nil {
		return *w
	}
	return ProgressWatch{}
}

// progressRun is one Run's watch. It lives in turnRuntime, so a user message —
// which is what starts a Run — is what zeroes it.
type progressRun struct {
	effects *evidence.EffectWatch
	idle    int
	stalled bool
	// promptAtEffect is the prompt size of the context when the run last did
	// something observable; the backstop counts only what grew past it.
	promptAtEffect int
}

// progressMark is where a round starts in the two records its effects land in.
type progressMark struct {
	receipts int
	todo     int
}

// ledgerMark is the receipt count to score a round against, or zero before any
// ledger exists.
func (a *Agent) ledgerMark() int {
	if a.task.ledger == nil {
		return 0
	}
	return a.task.ledger.Len()
}

func (a *Agent) markProgressRound() progressMark {
	return progressMark{receipts: a.ledgerMark(), todo: a.task.todoRevs.progress}
}

// settleProgressRound scores the round that just ran and reports the watch when
// it is stalled, or when it stops being so. The error is non-nil only when the
// user's pause setting asks for the run to end here.
func (a *Agent) settleProgressRound(ctx context.Context, state *turnRuntime, mark progressMark) error {
	cfg := a.progressWatchConfig()
	if cfg.Rounds <= 0 && cfg.TokenMultiple <= 0 {
		return nil
	}
	w := &state.watch
	// Without a ledger nothing is observed, and an unobserved round is not an
	// idle one: the round judgement stays silent rather than guess.
	if a.task.ledger != nil {
		if w.effects == nil {
			w.effects = evidence.NewEffectWatch()
		}
		roundReceipts := a.task.ledger.ReceiptsSince(mark.receipts)
		effect := w.effects.RoundHadEffect(roundReceipts)
		if effect || a.task.todoRevs.progress != mark.todo {
			w.idle, w.promptAtEffect = 0, state.budget.latestPromptTokens
		} else if evidence.HadBlockingWait(roundReceipts) {
			// A genuine blocking wait is not an idle round — the model is
			// waiting for work it started, not spinning. But it is not an
			// effect either: promptAtEffect stays put, so a loop of waits
			// still grows newInput and hits the token_multiple backstop.
			w.idle = 0
		} else if cfg.Rounds > 0 {
			w.idle++
		}
	}
	// New input is what the context gained since the last effect, not what the
	// run sent in total: re-sending the same context is not new input.
	newInput := max(state.budget.latestPromptTokens-w.promptAtEffect, 0)
	report := a.progressReport(cfg, w.idle, newInput)
	if !report.Stalled && !w.stalled {
		return nil
	}
	w.stalled = report.Stalled
	report.Pausing = report.Stalled && cfg.Pause
	a.svc.sink.Emit(event.Event{Kind: event.ProgressWatchEvent, ProgressWatch: &report})
	if !report.Pausing {
		return nil
	}
	return newNoProgressPause(report)
}

// emitPerseverationNotice reports a detected degenerate generation loop through
// the progress-watch channel. The guard calls it on the rising edge of a
// detection, so a loop that keeps tripping says so once and stays quiet until a
// scan that does not trip re-arms it. Nothing reaches the model.
func (a *Agent) emitPerseverationNotice(sink event.Sink) {
	cfg := a.progressWatchConfig()
	w := &a.turn.watch
	report := event.ProgressWatch{
		Stalled: true, Cause: event.ProgressWatchCausePerseveration,
		IdleRounds: w.idle, RoundLimit: max(cfg.Rounds, 0), Pausing: cfg.Pause,
	}
	// w.stalled lets the next clean round clear the notice through the same
	// report the round and token causes use.
	w.stalled = true
	sink.Emit(event.Event{Kind: event.ProgressWatchEvent, ProgressWatch: &report})
}

func (a *Agent) progressReport(cfg ProgressWatch, idle, newInput int) event.ProgressWatch {
	report := event.ProgressWatch{
		IdleRounds: idle, RoundLimit: max(cfg.Rounds, 0),
		PromptTokens: newInput, TokenMultiple: max(cfg.TokenMultiple, 0),
	}
	if window := a.ContextWindow(); window > 0 && cfg.TokenMultiple > 0 {
		report.TokenLimit = window * cfg.TokenMultiple
	}
	switch {
	case cfg.Rounds > 0 && idle >= cfg.Rounds:
		report.Cause = event.ProgressWatchCauseRounds
	case report.TokenLimit > 0 && newInput >= report.TokenLimit:
		report.Cause = event.ProgressWatchCauseTokens
	}
	report.Stalled = report.Cause != ""
	return report
}

// noProgressPause ends a Run the user asked to have paused once it stalls. The
// work is saved and the next message continues it with the watch zeroed.
type noProgressPause struct {
	limit  int
	key    string
	detail string
}

func newNoProgressPause(r event.ProgressWatch) *noProgressPause {
	if r.Cause == event.ProgressWatchCauseTokens {
		return &noProgressPause{limit: r.TokenMultiple, key: "progress_watch.token_multiple", detail: fmt.Sprintf(
			"%d new input tokens since the run last did anything observable, %d times the model's context window", r.PromptTokens, r.TokenMultiple)}
	}
	return &noProgressPause{limit: r.RoundLimit, key: "progress_watch.rounds", detail: fmt.Sprintf(
		"%d tool rounds in a row changed no file, moved no check or task step and brought back no delegated result", r.IdleRounds)}
}

func (e *noProgressPause) Error() string {
	return fmt.Sprintf("paused: %s — the work so far is saved; send another message to continue, or turn off progress_watch.pause", e.detail)
}

// perseverationPause ends a Run because the model kept repeating itself. Key
// names the setting that stopped it — the user's pause switch, or a spent retry
// budget — so a host points at the knob that actually ended the run instead of
// the other one. The work is saved and the next message continues it.
type perseverationPause struct {
	key    string
	detail string
	hint   string
}

func newPerseverationPause(key, detail, hint string) *perseverationPause {
	return &perseverationPause{key: key, detail: detail, hint: hint}
}

func (e *perseverationPause) Error() string {
	return fmt.Sprintf("paused: %s — the work so far is saved; send another message to continue, or %s", e.detail, e.hint)
}
