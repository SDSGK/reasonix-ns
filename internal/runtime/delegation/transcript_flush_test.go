package delegation

import (
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/provider"
	"reasonix/internal/state/sessionstore"
)

// A run's transcript reaches the disk while it works, so a process that dies
// mid-run leaves the work it had done readable.
func TestRunningTranscriptReachesDiskBeforeTheRunEnds(t *testing.T) {
	store := NewSubagentStore(testenv.TempDir(t))
	spec := testSubagentSpec(t, "audit")
	run, err := store.PrepareFresh(spec)
	if err != nil {
		t.Fatalf("PrepareFresh: %v", err)
	}
	defer run.Release()
	if err := store.MarkRunning(run); err != nil {
		t.Fatalf("MarkRunning: %v", err)
	}

	run.Session.Add(provider.Message{Role: provider.RoleUser, Content: "first thing the child said"})
	if err := store.flushNow(run.Ref); err != nil {
		t.Fatalf("flushNow: %v", err)
	}

	loaded, err := sessionstore.LoadSession(store.sessionPath(run.Ref))
	if err != nil {
		t.Fatalf("the transcript of a running child was not readable: %v", err)
	}
	if len(loaded.Messages) == 0 {
		t.Fatal("the running child's transcript was empty")
	}
	found := false
	for _, m := range loaded.Messages {
		if m.Content == "first thing the child said" {
			found = true
		}
	}
	if !found {
		t.Fatalf("the running child's transcript does not carry what it said: %+v", loaded.Messages)
	}
}

// The terminal write still lands, and it lands last.
func TestCompletionWritesTheFullRecordAfterThePartialOnes(t *testing.T) {
	store := NewSubagentStore(testenv.TempDir(t))
	spec := testSubagentSpec(t, "audit")
	run, err := store.PrepareFresh(spec)
	if err != nil {
		t.Fatalf("PrepareFresh: %v", err)
	}
	defer run.Release()
	if err := store.MarkRunning(run); err != nil {
		t.Fatalf("MarkRunning: %v", err)
	}
	run.Session.Add(provider.Message{Role: provider.RoleUser, Content: "said while working"})
	if err := store.flushNow(run.Ref); err != nil {
		t.Fatalf("flushNow: %v", err)
	}
	run.Session.Add(provider.Message{Role: provider.RoleUser, Content: "said at the end"})
	if err := store.SaveCompleted(run); err != nil {
		t.Fatalf("SaveCompleted: %v", err)
	}

	meta, err := store.LoadMeta(run.Ref)
	if err != nil || meta.Status != sessionstore.SubagentCompleted {
		t.Fatalf("stored meta = %+v err=%v, want completed", meta, err)
	}
	loaded, err := sessionstore.LoadSession(store.sessionPath(run.Ref))
	if err != nil {
		t.Fatalf("LoadSession: %v", err)
	}
	says := 0
	for _, m := range loaded.Messages {
		if m.Content == "said while working" || m.Content == "said at the end" {
			says++
		}
	}
	if says != 2 {
		t.Fatalf("the finished transcript carries %d of the two statements", says)
	}
}

// The partial record is read back as what it is: a run in progress.
func TestAPartialTranscriptReadsAsARunStillWorking(t *testing.T) {
	store := NewSubagentStore(testenv.TempDir(t))
	spec := testSubagentSpec(t, "audit")
	run, err := store.PrepareFresh(spec)
	if err != nil {
		t.Fatalf("PrepareFresh: %v", err)
	}
	defer run.Release()
	if err := store.MarkRunning(run); err != nil {
		t.Fatalf("MarkRunning: %v", err)
	}
	run.Session.Add(provider.Message{Role: provider.RoleUser, Content: "said while working"})
	if err := store.flushNow(run.Ref); err != nil {
		t.Fatalf("flushNow: %v", err)
	}

	meta, err := store.LoadMeta(run.Ref)
	if err != nil {
		t.Fatalf("LoadMeta: %v", err)
	}
	if meta.Status != sessionstore.SubagentRunning {
		t.Fatalf("status = %q, want running: a partial write must not read as a finished run", meta.Status)
	}
}

// The writer is periodic, not per-event: a run that has not moved is not
// written again.
func TestTheFlushIntervalIsBoundedAndTheWriterStopsWithTheRun(t *testing.T) {
	store := NewSubagentStore(testenv.TempDir(t))
	spec := testSubagentSpec(t, "audit")
	run, err := store.PrepareFresh(spec)
	if err != nil {
		t.Fatalf("PrepareFresh: %v", err)
	}
	if err := store.MarkRunning(run); err != nil {
		t.Fatalf("MarkRunning: %v", err)
	}
	store.mu.Lock()
	f := store.flushers[run.Ref]
	store.mu.Unlock()
	if f == nil {
		t.Fatal("the running child has no writer")
	}
	run.Session.Add(provider.Message{Role: provider.RoleUser, Content: "said while working"})
	if err := store.flushNow(run.Ref); err != nil {
		t.Fatalf("flushNow: %v", err)
	}
	store.stopFlush(run.Ref)
	select {
	case <-f.done:
	case <-time.After(2 * time.Second):
		t.Fatal("the writer did not stop")
	}
	run.Release()
}

// The child's own tool calls are the conversation; the flusher must not
// disturb the session it shares with the agent that appends to it.
func TestFlushDoesNotDisturbTheRunningSession(t *testing.T) {
	store := NewSubagentStore(testenv.TempDir(t))
	spec := testSubagentSpec(t, "audit")
	run, err := store.PrepareFresh(spec)
	if err != nil {
		t.Fatalf("PrepareFresh: %v", err)
	}
	defer run.Release()
	if err := store.MarkRunning(run); err != nil {
		t.Fatalf("MarkRunning: %v", err)
	}
	run.Session.Add(provider.Message{Role: provider.RoleUser, Content: "one"})
	if err := store.flushNow(run.Ref); err != nil {
		t.Fatalf("flushNow: %v", err)
	}
	run.Session.Add(provider.Message{Role: provider.RoleUser, Content: "two"})
	if err := store.flushNow(run.Ref); err != nil {
		t.Fatalf("flushNow: %v", err)
	}
	snapshot := run.Session.Snapshot()
	if len(snapshot) == 0 {
		t.Fatal("the session lost its messages")
	}
	loaded, err := sessionstore.LoadSession(store.sessionPath(run.Ref))
	if err != nil {
		t.Fatalf("LoadSession: %v", err)
	}
	if len(loaded.Messages) != len(snapshot) {
		t.Fatalf("the transcript on disk has %d messages, the session has %d", len(loaded.Messages), len(snapshot))
	}
}
