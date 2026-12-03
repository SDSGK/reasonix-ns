package sessionstore

import (
	"testing"
	"time"

	"reasonix/internal/base/testenv"
)

// The sidebar dot is driven by the outcome and by whether the person has
// looked at it since. These are the two facts that decide the colour.
func TestOutcomeIsUnreadUntilThePersonLooksAtIt(t *testing.T) {
	dir := testenv.TempDir(t)
	path := saveUnreadFixture(t, dir, "s.jsonl")
	at := time.Now().Truncate(time.Millisecond)

	if err := RecordSessionOutcome(path, OutcomeCompleted, at); err != nil {
		t.Fatal(err)
	}
	meta, ok, err := LoadBranchMeta(path)
	if err != nil || !ok {
		t.Fatalf("LoadBranchMeta: ok=%v err=%v", ok, err)
	}
	if meta.LastOutcome != OutcomeCompleted {
		t.Fatalf("LastOutcome = %q, want %q", meta.LastOutcome, OutcomeCompleted)
	}
	if !meta.OutcomeUnread() {
		t.Fatal("a fresh outcome must still want a look")
	}

	if err := MarkSessionViewed(path, at.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	meta, _, err = LoadBranchMeta(path)
	if err != nil {
		t.Fatal(err)
	}
	if meta.OutcomeUnread() {
		t.Fatal("looking at the conversation must clear the outcome")
	}
}

// A turn the person stopped themselves needs no attention: they know they
// stopped it.
func TestAStoppedTurnAsksForNothing(t *testing.T) {
	dir := testenv.TempDir(t)
	path := saveUnreadFixture(t, dir, "s.jsonl")

	if err := RecordSessionOutcome(path, OutcomeStopped, time.Now()); err != nil {
		t.Fatal(err)
	}
	meta, _, err := LoadBranchMeta(path)
	if err != nil {
		t.Fatal(err)
	}
	if meta.OutcomeUnread() {
		t.Fatal("a stopped turn must not ask for a look")
	}
}

// A run waiting on the person says so, and stops saying so once they answer.
func TestAwaitingIsClearedWhenThePersonAnswers(t *testing.T) {
	dir := testenv.TempDir(t)
	path := saveUnreadFixture(t, dir, "s.jsonl")
	at := time.Now().Truncate(time.Millisecond)

	if err := RecordSessionOutcome(path, OutcomeAwaiting, at); err != nil {
		t.Fatal(err)
	}
	meta, _, err := LoadBranchMeta(path)
	if err != nil {
		t.Fatal(err)
	}
	if !meta.OutcomeUnread() {
		t.Fatal("a pending question must want a look")
	}

	if err := ClearSessionAwaiting(path); err != nil {
		t.Fatal(err)
	}
	meta, _, err = LoadBranchMeta(path)
	if err != nil {
		t.Fatal(err)
	}
	if meta.LastOutcome != "" || meta.OutcomeUnread() {
		t.Fatalf("the answered question still asks: %+v", meta)
	}
}

// Clearing the pending question leaves another outcome alone: a turn that
// finished while the question was open still wants to be seen.
func TestClearingAwaitingLeavesARealOutcome(t *testing.T) {
	dir := testenv.TempDir(t)
	path := saveUnreadFixture(t, dir, "s.jsonl")

	if err := RecordSessionOutcome(path, OutcomeFailed, time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := ClearSessionAwaiting(path); err != nil {
		t.Fatal(err)
	}
	meta, _, err := LoadBranchMeta(path)
	if err != nil {
		t.Fatal(err)
	}
	if meta.LastOutcome != OutcomeFailed || !meta.OutcomeUnread() {
		t.Fatalf("the failed turn was lost: %+v", meta)
	}
}
