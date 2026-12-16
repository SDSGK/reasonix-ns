package sessioninbox

import "time"

// RecoveryReport splits what recovery did. A host-authored continuation (a
// background job's completion) is safe to replay — reading wait/bash_output is
// idempotent and its idempotency key is the event id — so it goes back on the
// queue. Only user-authored in-flight items become reviewable work that pauses
// the queue, because those are the ones a person may need to weigh in on.
type RecoveryReport struct {
	Requeued  int
	Uncertain int
}

// RecoverOrphanedInFlight converts admitted items that no live Controller owns
// into reviewable pending work. The transition is atomic so a crash cannot
// leave only part of a multi-item active set recoverable.
func (s *Store) RecoverOrphanedInFlight(ownedIDs []string) (RecoveryReport, error) {
	owned := make(map[string]struct{}, len(ownedIDs))
	for _, id := range ownedIDs {
		if id != "" {
			owned[id] = struct{}{}
		}
	}
	return s.RecoverOrphanedInFlightOwnedBy(func(id string) bool {
		_, ok := owned[id]
		return ok
	})
}

// RecoverOrphanedInFlightOwnedBy resolves live ownership only after the Store
// transaction is current. The callback must be lock-free and must not call
// Store methods; Controller uses sync.Map-backed ownership so a newly admitted
// item cannot be recovered from a stale pre-transaction snapshot.
func (s *Store) RecoverOrphanedInFlightOwnedBy(ownedBy func(string) bool) (RecoveryReport, error) {
	if s == nil {
		return RecoveryReport{}, ErrClosed
	}
	isOwned := func(id string) bool {
		return ownedBy != nil && ownedBy(id)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	needsRecovery := false
	for i := range s.man.Items {
		if isOwned(s.man.Items[i].ID) {
			continue
		}
		switch s.man.Items[i].State {
		case StateRunning, StateSteerAccepted, StateSteerConsumed:
			needsRecovery = true
		}
	}
	if !needsRecovery {
		return RecoveryReport{}, nil
	}
	release, err := s.beginDiskTransactionLocked()
	if err != nil {
		return RecoveryReport{}, err
	}
	defer release()
	if err := s.mutableLocked(); err != nil {
		return RecoveryReport{}, err
	}

	next := s.man.clone()
	now := time.Now().UTC()
	report := RecoveryReport{}
	for i := range next.Items {
		if isOwned(next.Items[i].ID) {
			continue
		}
		switch next.Items[i].State {
		case StateRunning, StateSteerAccepted, StateSteerConsumed:
			next.Items[i].UpdatedAt = now
			if next.Items[i].Origin.IsHost() {
				// Background continuation: replaying is side-effect free and the
				// idempotency key keeps it from being admitted twice. Put it back
				// on the FIFO and let the controller kick dispatch.
				next.Items[i].State = StateQueued
				next.Items[i].Intent = IntentFollowup
				next.Items[i].BlockReason, next.Items[i].BlockCode = "", ""
				report.Requeued++
			} else {
				next.Items[i].State = StateUncertain
				next.Items[i].BlockReason = "in-flight owner is no longer active"
				next.Items[i].BlockCode = BlockOwnerInactive
				report.Uncertain++
			}
		}
	}
	if report.Requeued == 0 && report.Uncertain == 0 {
		return report, nil
	}
	// RecoveredN feeds the "N unfinished instructions" notice: only user items
	// belong there. A host continuation never pauses the queue on its own, and
	// an unrelated pre-existing pause is left exactly as it was.
	if report.Uncertain > 0 {
		next.Paused = true
		next.PauseCode = PauseRecovered
		next.Recovered = true
		next.RecoveredN = min(len(next.Items), next.RecoveredN+report.Uncertain)
	}
	if err := s.commitManifestLocked(next); err != nil {
		return RecoveryReport{}, err
	}
	s.notifyLocked(s.snapshotLocked())
	return report, nil
}
