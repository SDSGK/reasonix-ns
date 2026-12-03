package agent

import (
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/diff"
	"reasonix/internal/base/testenv"
)

// The net of a conversation is what it changed, not what each call happened
// to add: a file edited twice is one change.
func TestSessionChangesCountTheNetNotEachCall(t *testing.T) {
	root := testenv.TempDir(t)
	tr := newSessionChanges(root)
	path := "a.txt"
	write(t, root, path, "one\ntwo\nthree\n")

	tr.captureBaseline([]string{path})
	write(t, root, path, "one\ntwo changed\nthree\n")
	tr.captureCurrent([]string{path})
	write(t, root, path, "one\ntwo changed\nthree\nfour\n")
	tr.captureCurrent([]string{path})

	got := tr.summary()
	if len(got) != 1 {
		t.Fatalf("summary = %+v, want one entry for the file", got)
	}
	if got[0].Kind != diff.Modify {
		t.Errorf("kind = %q, want %q", got[0].Kind, diff.Modify)
	}
	if got[0].Added != 2 || got[0].Removed != 1 {
		t.Errorf("added/removed = %d/%d, want 2/1: the net of two edits is one line replaced and one line added", got[0].Added, got[0].Removed)
	}
	if got[0].Diff == "" {
		t.Error("the change carries no diff to show")
	}
}

// A file the conversation created is a creation, and one it removed is a
// deletion. Neither is a modification of nothing.
func TestSessionChangesTellCreatedFromModifiedFromDeleted(t *testing.T) {
	root := testenv.TempDir(t)
	tr := newSessionChanges(root)

	tr.captureBaseline([]string{"new.txt"})
	write(t, root, "new.txt", "hello\n")
	tr.captureCurrent([]string{"new.txt"})

	// A file that was there and is now gone was deleted; one the
	// conversation created and then removed is no change at all.
	write(t, root, "gone.txt", "hello\n")
	tr.captureBaseline([]string{"gone.txt"})
	os.Remove(filepath.Join(root, "gone.txt"))
	tr.captureCurrent([]string{"gone.txt"})

	kinds := map[string]diff.Kind{}
	for _, c := range tr.summary() {
		kinds[c.Path] = c.Kind
	}
	if kinds["new.txt"] != diff.Create {
		t.Errorf("new.txt kind = %q, want %q", kinds["new.txt"], diff.Create)
	}
	if kinds["gone.txt"] != diff.Delete {
		t.Errorf("gone.txt kind = %q, want %q", kinds["gone.txt"], diff.Delete)
	}
}

// A file the conversation left alone is not a change, and the second capture
// of a path must not become its baseline — that would hide the change the
// conversation actually made.
func TestSessionChangesLeaveUntouchedFilesOut(t *testing.T) {
	root := testenv.TempDir(t)
	tr := newSessionChanges(root)
	write(t, root, "same.txt", "same\n")

	tr.captureBaseline([]string{"same.txt"})
	tr.captureCurrent([]string{"same.txt"})
	if got := tr.summary(); len(got) != 0 {
		t.Fatalf("summary = %+v, want nothing for a file nobody changed", got)
	}

	tr.captureBaseline([]string{"same.txt"})
	write(t, root, "same.txt", "different\n")
	tr.captureCurrent([]string{"same.txt"})
	if got := tr.summary(); len(got) != 1 {
		t.Fatalf("summary = %+v, want the change the second round made", got)
	}
}

// The tracker is per conversation: a new one starts from nothing, which is
// what makes the next conversation count its own work again.
func TestANewTrackerCountsOnlyItsOwnWork(t *testing.T) {
	root := testenv.TempDir(t)
	write(t, root, "a.txt", "before\n")

	first := newSessionChanges(root)
	first.captureBaseline([]string{"a.txt"})
	write(t, root, "a.txt", "after\n")
	first.captureCurrent([]string{"a.txt"})
	if got := first.summary(); len(got) != 1 {
		t.Fatalf("the first conversation saw %d changes, want 1", len(got))
	}

	second := newSessionChanges(root)
	second.captureBaseline([]string{"a.txt"})
	second.captureCurrent([]string{"a.txt"})
	if got := second.summary(); len(got) != 0 {
		t.Fatalf("the second conversation saw %d changes, want none: it starts afresh", len(got))
	}
}

func write(t *testing.T, root, path, body string) {
	t.Helper()
	full := filepath.Join(root, path)
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}
