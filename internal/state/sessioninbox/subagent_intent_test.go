package sessioninbox

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

// A message for a sub-agent run keeps its own intent: the store does not
// turn it into a follow-up, because a follow-up is read as a word of this
// conversation and this message is addressed to a run.
func TestAMessageForASubagentRunKeepsItsIntent(t *testing.T) {
	s := openIntentStore(t)
	rec, err := s.Enqueue(EnqueueRequest{
		Intent: IntentSubagentContinue,
		Envelope: PromptEnvelope{
			DisplayText: "keep going",
			SubmitText:  "keep going",
			Extra:       map[string]string{"subagent_ref": "sa_1"},
		},
	})
	if err != nil {
		t.Fatalf("enqueue: %v", err)
	}
	meta, env, err := s.ReadItem(rec.ItemID)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if meta.Intent != IntentSubagentContinue {
		t.Fatalf("intent = %q, want %q", meta.Intent, IntentSubagentContinue)
	}
	if env.Extra["subagent_ref"] != "sa_1" {
		t.Fatalf("extra = %v, want the run it is for", env.Extra)
	}
}

// The dispatcher takes the queued message out in the order it was written,
// beside the ordinary follow-ups.
func TestAMessageForASubagentRunIsDispatchedInOrder(t *testing.T) {
	s := openIntentStore(t)
	first, err := s.Enqueue(EnqueueRequest{
		Intent:   IntentSubagentContinue,
		Envelope: PromptEnvelope{DisplayText: "to the run", SubmitText: "to the run"},
	})
	if err != nil {
		t.Fatalf("enqueue: %v", err)
	}
	if _, err := s.Enqueue(EnqueueRequest{
		Intent:   IntentFollowup,
		Envelope: PromptEnvelope{DisplayText: "to the session", SubmitText: "to the session"},
	}); err != nil {
		t.Fatalf("enqueue: %v", err)
	}
	meta, ok, err := s.NextQueued()
	if err != nil || !ok {
		t.Fatalf("next queued: ok=%v err=%v", ok, err)
	}
	if meta.ID != first.ItemID {
		t.Fatalf("dispatched %q, want the message written first (%q)", meta.ID, first.ItemID)
	}
}

// A message for a sub-agent run is not guidance and not a word of this
// conversation: it cannot be turned into either.
func TestAMessageForASubagentRunIsNotConvertedIntoAFollowup(t *testing.T) {
	s := openIntentStore(t)
	rec, err := s.Enqueue(EnqueueRequest{
		Intent:   IntentSubagentContinue,
		Envelope: PromptEnvelope{DisplayText: "to the run", SubmitText: "to the run"},
	})
	if err != nil {
		t.Fatalf("enqueue: %v", err)
	}
	if err := s.ConvertIntent(rec.ItemID, IntentFollowup); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("convert: %v, want ErrInvalidState", err)
	}
	meta, _, err := s.ReadItem(rec.ItemID)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if meta.Intent != IntentSubagentContinue {
		t.Fatalf("intent = %q, want it to stay %q", meta.Intent, IntentSubagentContinue)
	}
}

func openIntentStore(t *testing.T) *Store {
	t.Helper()
	dir := testenv.TempDir(t)
	session := filepath.Join(dir, "s.jsonl")
	if err := os.WriteFile(session, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	s, err := Open(session, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	return s
}
