package control

import (
	"log/slog"
	"time"

	"reasonix/internal/state/sessionstore"
)

// MarkSessionViewed records that the person has seen the open session. The
// kernel never infers it: the frontend that knows which pane has the person's
// attention calls this. Only the session sidecar is written.
func (c *Controller) MarkSessionViewed() error {
	return sessionstore.MarkSessionViewed(c.SessionPath(), time.Now())
}

// recordTurnFinished stamps a turn's end on the session sidecar before TurnDone
// is delivered, so a frontend refreshing its list on that event already sees
// the mark. A turn the person cancelled does not leave the session unread.
func (c *Controller) recordTurnFinished(cancelled bool) {
	c.mu.Lock()
	closed := c.gate.closed
	c.mu.Unlock()
	if closed {
		return
	}
	if err := sessionstore.RecordSessionFinished(c.SessionPath(), time.Now(), !cancelled); err != nil {
		slog.Warn("controller: record turn finished", "err", err)
	}
}

// recordTurnOutcome stamps how the turn ended, so the sidebar can colour the
// conversation's dot without opening it. A turn the person stopped is stopped
// whatever the executor reported; a turn that raised is failed; the rest are
// completed. It is written next to the finish mark, never instead of it.
func (c *Controller) recordTurnOutcome(outcome string) {
	if outcome == "" {
		return
	}
	c.mu.Lock()
	closed := c.gate.closed
	c.mu.Unlock()
	if closed {
		return
	}
	if err := sessionstore.RecordSessionOutcome(c.SessionPath(), outcome, time.Now()); err != nil {
		slog.Warn("controller: record turn outcome", "err", err)
	}
}

// recordAwaitingOutcome marks the conversation as waiting on the person: an
// approval or a question is open and the run cannot go on without an answer.
// The mark is cleared when the answer arrives.
func (c *Controller) recordAwaitingOutcome() {
	c.mu.Lock()
	closed := c.gate.closed
	c.mu.Unlock()
	if closed {
		return
	}
	if err := sessionstore.RecordSessionOutcome(c.SessionPath(), sessionstore.OutcomeAwaiting, time.Now()); err != nil {
		slog.Warn("controller: record awaiting outcome", "err", err)
	}
}

// clearAwaitingOutcome drops the "waiting on you" mark once the person has
// answered: nothing is pending any more.
func (c *Controller) clearAwaitingOutcome() {
	c.mu.Lock()
	closed := c.gate.closed
	c.mu.Unlock()
	if closed {
		return
	}
	if err := sessionstore.ClearSessionAwaiting(c.SessionPath()); err != nil {
		slog.Warn("controller: clear awaiting outcome", "err", err)
	}
}
