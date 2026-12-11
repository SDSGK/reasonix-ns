package tool

import "context"

// WaitPhaseReporter carries the host's "begin/end waiting" callbacks to a
// wait call. The agent installs it on the tool context so a wait that really
// parks can move the turn's phase to "waiting" and back to "working" when it
// returns. Jobs fires the pair only around a real block, so no phase flip is
// announced for a wait over finished work.
//
// The callbacks are stored as a pair so a reporter is either fully installed
// or absent; a half-wired reporter could end a phase that never began.
type WaitPhaseReporter struct {
	onBlock   func()
	onUnblock func()
}

type waitPhaseReporterKey struct{}

// WithWaitPhaseReporter installs the phase callbacks for the tool call under
// ctx. Either callback may be nil, which makes that side a no-op.
func WithWaitPhaseReporter(ctx context.Context, onBlock, onUnblock func()) context.Context {
	if ctx == nil {
		return ctx
	}
	return context.WithValue(ctx, waitPhaseReporterKey{}, &WaitPhaseReporter{
		onBlock:   onBlock,
		onUnblock: onUnblock,
	})
}

// WaitPhaseReporterFrom returns the reporter a tool call carries, or a nil
// pair when it has none (a headless wait, or a caller that does not track
// phases). Callers treat a nil pair as "no announcement".
func WaitPhaseReporterFrom(ctx context.Context) (func(), func()) {
	if ctx == nil {
		return nil, nil
	}
	r, _ := ctx.Value(waitPhaseReporterKey{}).(*WaitPhaseReporter)
	if r == nil {
		return nil, nil
	}
	return r.onBlock, r.onUnblock
}
