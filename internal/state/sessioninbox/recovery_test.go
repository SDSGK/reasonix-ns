package sessioninbox

import (
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

func TestRecoverOrphanedInFlightPreservesOwnedAndPendingItems(t *testing.T) {
	s, err := Open(filepath.Join(testenv.TempDir(t), "s.jsonl"), Limits{})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	enqueue := func(text string) string {
		rec, enqueueErr := s.Enqueue(EnqueueRequest{Envelope: PromptEnvelope{SubmitText: text}})
		if enqueueErr != nil {
			t.Fatal(enqueueErr)
		}
		return rec.ItemID
	}
	queued := enqueue("queued")
	owned := enqueue("owned accepted")
	orphanedAccepted := enqueue("orphaned accepted")
	orphanedRunning := enqueue("orphaned running")
	if err := s.SetState(owned, StateSteerAccepted, ""); err != nil {
		t.Fatal(err)
	}
	if err := s.SetState(orphanedAccepted, StateSteerConsumed, ""); err != nil {
		t.Fatal(err)
	}
	if err := s.ClaimItem(orphanedRunning); err != nil {
		t.Fatal(err)
	}

	report, err := s.RecoverOrphanedInFlight([]string{owned})
	if err != nil {
		t.Fatal(err)
	}
	if report.Uncertain != 2 || report.Requeued != 0 {
		t.Fatalf("recovery = %+v, want 2 uncertain and 0 requeued", report)
	}
	snap := s.Snapshot()
	if !snap.Paused || !snap.Recovered || snap.RecoveredN != 2 {
		t.Fatalf("recovery metadata = %+v", snap)
	}
	states := make(map[string]InboxState, len(snap.Items))
	for _, item := range snap.Items {
		states[item.ID] = item.State
	}
	if states[queued] != StateQueued || states[owned] != StateSteerAccepted ||
		states[orphanedAccepted] != StateUncertain || states[orphanedRunning] != StateUncertain {
		t.Fatalf("recovered states = %+v", states)
	}

	for _, item := range snap.Items {
		if item.State == StateUncertain && item.BlockCode != BlockOwnerInactive {
			t.Fatalf("recovered item %s has BlockCode %q, want %q", item.ID, item.BlockCode, BlockOwnerInactive)
		}
	}

	if again, err := s.RecoverOrphanedInFlight([]string{owned}); err != nil || (again.Uncertain != 0 || again.Requeued != 0) {
		t.Fatalf("idempotent recovery = %+v, err=%v", again, err)
	}
}

func TestRecoveryRequeuesHostContinuationsWithoutPausing(t *testing.T) {
	s, err := Open(filepath.Join(testenv.TempDir(t), "s.jsonl"), Limits{})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	enqueue := func(text string, origin PromptOrigin) string {
		rec, enqueueErr := s.Enqueue(EnqueueRequest{
			Origin:   origin,
			Intent:   IntentSteer,
			Envelope: PromptEnvelope{SubmitText: text},
		})
		if enqueueErr != nil {
			t.Fatal(enqueueErr)
		}
		return rec.ItemID
	}
	hostRunning := enqueue("host continuation", OriginHost)
	hostAccepted := enqueue("host accepted", OriginHost)
	if err := s.SetState(hostAccepted, StateSteerAccepted, ""); err != nil {
		t.Fatal(err)
	}
	if err := s.ClaimItem(hostRunning); err != nil {
		t.Fatal(err)
	}

	report, err := s.RecoverOrphanedInFlight(nil)
	if err != nil {
		t.Fatal(err)
	}
	if report.Requeued != 2 || report.Uncertain != 0 {
		t.Fatalf("recovery = %+v, want 2 requeued and 0 uncertain", report)
	}
	snap := s.Snapshot()
	if snap.Paused || snap.Recovered || snap.RecoveredN != 0 {
		t.Fatalf("host-only recovery must not pause the queue: %+v", snap)
	}
	states := make(map[string]InboxState, len(snap.Items))
	for _, item := range snap.Items {
		states[item.ID] = item.State
	}
	if states[hostRunning] != StateQueued || states[hostAccepted] != StateQueued {
		t.Fatalf("host continuations must be back on the queue: %+v", states)
	}
	for _, item := range snap.Items {
		if item.State == StateQueued && item.Intent != IntentFollowup {
			t.Fatalf("requeued item %s has intent %q, want followup", item.ID, item.Intent)
		}
		if item.BlockCode != "" || item.BlockReason != "" {
			t.Fatalf("requeued item %s still carries a block: %q / %q", item.ID, item.BlockCode, item.BlockReason)
		}
	}
}

func TestRecoveryHostAndUserMixedOnlyUserPauses(t *testing.T) {
	s, err := Open(filepath.Join(testenv.TempDir(t), "s.jsonl"), Limits{})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	enqueue := func(text string, origin PromptOrigin) string {
		rec, enqueueErr := s.Enqueue(EnqueueRequest{Origin: origin, Envelope: PromptEnvelope{SubmitText: text}})
		if enqueueErr != nil {
			t.Fatal(enqueueErr)
		}
		return rec.ItemID
	}
	host := enqueue("host", OriginHost)
	user := enqueue("user", OriginUser)
	if err := s.ClaimItem(host); err != nil {
		t.Fatal(err)
	}
	if err := s.ClaimItem(user); err != nil {
		t.Fatal(err)
	}

	report, err := s.RecoverOrphanedInFlight(nil)
	if err != nil {
		t.Fatal(err)
	}
	if report.Requeued != 1 || report.Uncertain != 1 {
		t.Fatalf("recovery = %+v, want 1 requeued and 1 uncertain", report)
	}
	snap := s.Snapshot()
	if !snap.Paused || snap.RecoveredN != 1 {
		t.Fatalf("user item must pause with RecoveredN=1: %+v", snap)
	}
	states := make(map[string]InboxState, len(snap.Items))
	for _, item := range snap.Items {
		states[item.ID] = item.State
	}
	if states[host] != StateQueued || states[user] != StateUncertain {
		t.Fatalf("mixed recovery states = %+v", states)
	}
}
