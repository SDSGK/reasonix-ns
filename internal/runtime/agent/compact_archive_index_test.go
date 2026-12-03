package agent

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
)

// The archive is complete but big, so a model that only needs the shape of
// the past would have to read all of it to learn that. The index is the map:
// what was said, what was touched, how much there is.
func TestAnArchivedFoldWritesAnIndexBesideTheRecord(t *testing.T) {
	sess := foldableSessionOverForce(60)
	for i := range sess.Messages {
		if sess.Messages[i].Role == provider.RoleAssistant {
			sess.Messages[i].Content = "decided: keep the public API stable"
		}
	}
	var done event.Compaction
	a, _, dir := archiveAgent(t, sess, event.FuncSink(func(e event.Event) {
		if e.Kind == event.CompactionDone {
			done = e.Compaction
		}
	}))

	if _, err := a.CompactNow(context.Background(), CompactRequest{}); err != nil {
		t.Fatalf("CompactNow: %v", err)
	}
	indexes, err := filepath.Glob(filepath.Join(dir, "session.outputs", "index-*.md"))
	if err != nil || len(indexes) != 1 {
		t.Fatalf("index files = %v (%v), want exactly one beside the transcript", indexes, err)
	}
	// The index is named apart from the fold on purpose: a glob that counts
	// folds must not count the map to them.
	folds, err := filepath.Glob(filepath.Join(dir, "session.outputs", "fold-*.md"))
	if err != nil || len(folds) != 1 {
		t.Fatalf("fold files = %v (%v), want exactly one", folds, err)
	}
	if !strings.Contains(done.Summary, indexes[0]) {
		t.Fatalf("the pointer does not name the index %s:\n%s", indexes[0], done.Summary)
	}
	body, err := os.ReadFile(indexes[0])
	if err != nil {
		t.Fatalf("read index: %v", err)
	}
	text := string(body)
	if !strings.Contains(text, "keep the public API stable") {
		t.Fatalf("the index does not quote what was said:\n%s", text)
	}
	if !strings.Contains(text, folds[0]) {
		t.Fatalf("the index does not name the record it maps:\n%s", text)
	}
	if !strings.Contains(text, "Archive index") {
		t.Fatalf("the index does not say what it is:\n%s", text)
	}
}

// The index is the cheap read. The pointer carries its path and nothing more,
// so the context pays for one line rather than for the map's whole text.
func TestThePointerNamesTheIndexWithoutCarryingIt(t *testing.T) {
	sess := foldableSessionOverForce(60)
	var done event.Compaction
	a, _, _ := archiveAgent(t, sess, event.FuncSink(func(e event.Event) {
		if e.Kind == event.CompactionDone {
			done = e.Compaction
		}
	}))
	if _, err := a.CompactNow(context.Background(), CompactRequest{}); err != nil {
		t.Fatalf("CompactNow: %v", err)
	}
	if !strings.Contains(done.Summary, "Index: ") {
		t.Fatalf("the pointer does not offer the index:\n%s", done.Summary)
	}
	visible := a.window().modelVisibleMessages()
	for _, m := range visible {
		if strings.Contains(m.Content, "Archive index") {
			t.Fatalf("the index itself reached the context:\n%s", m.Content)
		}
	}
}
