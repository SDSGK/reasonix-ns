package sessioninbox

import (
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

// A queue that is paused holds a steer as a follow-up, so the message is not
// lost. The rewrite was a way to hold it, never a decision about what it was:
// when the pause lifts, the message is a steer again. A follow-up the person
// really wanted carries no such memory and stays one.
func TestAPauseLiftedGivesBackTheSteerItHeld(t *testing.T) {
	session := filepath.Join(testenv.TempDir(t), "s.jsonl")
	s, err := Open(session, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)

	steer, err := s.Enqueue(EnqueueRequest{
		Intent:   IntentSteer,
		Envelope: PromptEnvelope{DisplayText: "steer me", SubmitText: "steer me", RawText: "steer me"},
	})
	if err != nil {
		t.Fatalf("enqueue the steer: %v", err)
	}
	queued, err := s.Enqueue(EnqueueRequest{
		Intent:   IntentFollowup,
		Envelope: PromptEnvelope{DisplayText: "queue this", SubmitText: "queue this", RawText: "queue this"},
	})
	if err != nil {
		t.Fatalf("enqueue the follow-up: %v", err)
	}

	if err := s.Pause(PauseTurnRecord); err != nil {
		t.Fatal(err)
	}
	// The queue is paused, so the steer that arrives now is held as a
	// follow-up - the way the kernel holds it.
	if err := s.ConvertIntent(steer.ItemID, IntentFollowup); err != nil {
		t.Fatalf("hold the steer: %v", err)
	}
	if got := s.Snapshot(); got.Items[0].Intent != IntentFollowup {
		t.Fatalf("held intent = %q, want the follow-up the pause wrote", got.Items[0].Intent)
	}

	if err := s.Resume(); err != nil {
		t.Fatal(err)
	}
	snap := s.Snapshot()
	if snap.Items[0].Intent != IntentSteer {
		t.Fatalf("resumed intent = %q, want the steer back", snap.Items[0].Intent)
	}
	if snap.Items[0].OriginalIntent != "" {
		t.Fatalf("the memory of the rewrite is still there: %q", snap.Items[0].OriginalIntent)
	}
	if snap.Items[1].Intent != IntentFollowup {
		t.Fatalf("the follow-up the person wanted = %q, want it left alone", snap.Items[1].Intent)
	}
	_ = queued
}

// The memory of the rewrite has to survive a restart: the queue may be
// paused by one process and resumed by another.
func TestASteerHeldByAPauseIsStillASteerAfterTheStoreIsReopened(t *testing.T) {
	session := filepath.Join(testenv.TempDir(t), "s.jsonl")
	s, err := Open(session, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	steer, err := s.Enqueue(EnqueueRequest{
		Intent:   IntentSteer,
		Envelope: PromptEnvelope{DisplayText: "steer me", SubmitText: "steer me", RawText: "steer me"},
	})
	if err != nil {
		t.Fatalf("enqueue the steer: %v", err)
	}
	if err := s.Pause(PauseTurnRecord); err != nil {
		t.Fatal(err)
	}
	if err := s.ConvertIntent(steer.ItemID, IntentFollowup); err != nil {
		t.Fatalf("hold the steer: %v", err)
	}
	s.Close()

	s, err = Open(session, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	if err := s.Resume(); err != nil {
		t.Fatal(err)
	}
	if got := s.Snapshot().Items[0].Intent; got != IntentSteer {
		t.Fatalf("resumed intent = %q, want the steer back", got)
	}
}
