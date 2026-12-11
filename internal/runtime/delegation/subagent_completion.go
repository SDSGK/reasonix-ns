package delegation

import (
	"context"

	"reasonix/internal/runtime/agent"
)

// RunFinished is the terminal fact about a dispatched sub-agent. It is named
// for the parent session so the host can wake the right conversation: a run
// that outlives its turn must still report back to where it was spawned.
type RunFinished struct {
	Ref           string
	Title         string
	Status        RunState
	ParentSession string
}

// CompletionObserver is told when a dispatched run reaches a terminal state.
// The host uses it to wake the parent conversation; a nil observer means the
// parent is never told, which is what a session that persists nothing wants.
// It lives in delegation (not control) so the dependency stays one-way:
// session/control imports delegation, never the reverse.
type CompletionObserver interface {
	OnSubagentFinished(ev RunFinished)
}

// setCompletionObserver swaps the observer under the runner's lock. A runtime
// switch can replace the serving controller while a background run is ending;
// the lock makes the hand-off atomic instead of racing the notification.
func (r *Runner) SetCompletionObserver(observer CompletionObserver) {
	r.observerMu.Lock()
	r.completionObserver = observer
	r.observerMu.Unlock()
}

// observeCompletion reports a terminal run. It intentionally swallows a nil
// observer: the run already recorded its own outcome in the store, so a host
// that cannot take the event costs nothing and loses no result.
func (r *Runner) observeCompletion(run *StartedRun, err error, ctx context.Context) {
	r.observerMu.Lock()
	observer := r.completionObserver
	r.observerMu.Unlock()
	if observer == nil || run == nil || run.run == nil {
		return
	}
	status := RunFailed
	switch {
	case ctx.Err() != nil:
		status = RunCancelled
	case err == nil:
		status = RunCompleted
	}
	observer.OnSubagentFinished(RunFinished{
		Ref:           run.Ref(),
		Title:         run.spec.Title,
		Status:        status,
		ParentSession: agent.ParentSession(run.ctx),
	})
}
