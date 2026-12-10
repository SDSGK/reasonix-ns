package delegation

import (
	"errors"
	"reasonix/internal/state/sessionstore"
	"time"
)

func (s *SubagentStore) saveTerminal(run *SubagentRun, status sessionstore.SubagentStatus, reason string) error {
	if s == nil || run == nil || run.Ref == "" {
		return nil
	}
	if s.parentDestroyed(run) {
		return nil
	}
	// The terminal write lands after every partial one, so the finished
	// transcript is the last thing this run writes.
	s.stopFlush(run.Ref)
	branchErr := s.ensureBranchCreatedAt(s.sessionPath(run.Ref), run.Meta.CreatedAt)
	var sessionErr error
	if run.Session != nil {
		sessionErr = run.Session.Save(s.sessionPath(run.Ref))
	}
	meta := run.Meta
	meta.Status, meta.TerminalReason = status, reason
	meta.UpdatedAt = time.Now().UTC()
	run.Meta = meta
	if err := errors.Join(branchErr, sessionErr, s.saveMeta(meta)); err != nil {
		return err
	}
	// The run is over, failed or cancelled: a waiter for its answer is
	// released, and the refusal that follows names what happened.
	s.markDone(run.Ref)
	return nil
}
