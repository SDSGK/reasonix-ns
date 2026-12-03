package sessionstore

import "time"

// Unread reports a turn that finished after the person last looked.
func (m BranchMeta) Unread() bool { return m.FinishedAt.After(m.ViewedAt) }

// RecordSessionFinished stamps the end of a turn. unread=false is a turn the
// person ended themselves: they were there, so the stamp advances ViewedAt too.
// The stamp never precedes ViewedAt, so a clock that ran backwards cannot hide it.
func RecordSessionFinished(sessionPath string, at time.Time, unread bool) error {
	if sessionPath == "" || !sessionArtifactsHaveContent(sessionPath) {
		return nil
	}
	return UpdateBranchMeta(sessionPath, false, func(m *BranchMeta) error {
		at = at.UTC()
		if !at.After(m.ViewedAt) {
			at = m.ViewedAt.Add(time.Nanosecond)
		}
		if at.After(m.FinishedAt) {
			m.FinishedAt = at
		}
		if !unread {
			m.ViewedAt = m.FinishedAt
		}
		return nil
	})
}

// MarkSessionViewed records that the person has seen the session as it
// stands. A session with nothing new to look at, or no sidecar, is left
// untouched, so opening one costs no write. ViewedAt only moves forward,
// and it covers both halves of what is new: a turn that finished, and an
// outcome recorded after it.
func MarkSessionViewed(sessionPath string, at time.Time) error {
	if sessionPath == "" {
		return nil
	}
	m, ok, err := loadBranchMetaRetry(sessionPath)
	if err != nil || !ok {
		return err
	}
	if !m.Unread() && !m.OutcomeUnread() {
		return nil
	}
	return UpdateBranchMeta(sessionPath, false, func(m *BranchMeta) error {
		at = at.UTC()
		if at.Before(m.FinishedAt) {
			at = m.FinishedAt
		}
		if at.Before(m.LastOutcomeAt) {
			at = m.LastOutcomeAt
		}
		if at.After(m.ViewedAt) {
			m.ViewedAt = at
		}
		return nil
	})
}
