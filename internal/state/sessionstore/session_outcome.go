package sessionstore

import "time"

// How a turn ended. These are the endings a person can act on: it
// finished, it broke, it was stopped on purpose, or it is waiting on them.
const (
	// OutcomeCompleted means the turn ran to its end and said what it came to say.
	OutcomeCompleted = "completed"
	// OutcomeFailed means the turn ended in an error.
	OutcomeFailed = "failed"
	// OutcomeStopped means the person ended the turn themselves.
	OutcomeStopped = "stopped"
	// OutcomeAwaiting means the run is blocked on the person: an approval or
	// a question is waiting for an answer. It is the one outcome that is not
	// final — the turn resumes when the person answers.
	OutcomeAwaiting = "awaiting"
)

// OutcomeNeedsAttention reports whether an outcome is one a person has not
// looked at yet, and so still wants the sidebar to say so. A stopped turn
// does not: the person ended it themselves, so they know.
func OutcomeNeedsAttention(outcome string) bool {
	switch outcome {
	case OutcomeCompleted, OutcomeFailed, OutcomeAwaiting:
		return true
	}
	return false
}

// RecordSessionOutcome stamps how the last turn ended on the session sidecar.
// It is a separate write from RecordSessionFinished because the outcome is a
// fact about the run, not about whether the person has looked at it yet: a
// finished turn can be unread, and the dot needs both halves.
func RecordSessionOutcome(sessionPath string, outcome string, at time.Time) error {
	if sessionPath == "" || outcome == "" || !sessionArtifactsHaveContent(sessionPath) {
		return nil
	}
	return UpdateBranchMeta(sessionPath, false, func(m *BranchMeta) error {
		m.LastOutcome = outcome
		at = at.UTC()
		if at.IsZero() {
			at = time.Now().UTC()
		}
		// The stamp only moves forward: a clock that ran backwards cannot make
		// an outcome look newer than the look that already covered it.
		if !at.Before(m.LastOutcomeAt) {
			m.LastOutcomeAt = at
		}
		return nil
	})
}

// ClearSessionAwaiting removes a pending "needs you" mark, for a run that
// stopped waiting on the person: the question was answered, so nothing is
// pending. It leaves another outcome alone: a turn that finished while the
// question was open still wants to be seen.
func ClearSessionAwaiting(sessionPath string) error {
	if sessionPath == "" || !sessionArtifactsHaveContent(sessionPath) {
		return nil
	}
	return UpdateBranchMeta(sessionPath, false, func(m *BranchMeta) error {
		if m.LastOutcome != OutcomeAwaiting {
			return nil
		}
		m.LastOutcome = ""
		m.LastOutcomeAt = time.Time{}
		return nil
	})
}

// OutcomeUnread reports an outcome the person has not looked at yet: one
// that happened after their last look at the conversation, and that wants
// their attention.
func (m BranchMeta) OutcomeUnread() bool {
	return OutcomeNeedsAttention(m.LastOutcome) && m.LastOutcomeAt.After(m.ViewedAt)
}
