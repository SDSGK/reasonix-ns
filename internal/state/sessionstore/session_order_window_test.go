package sessionstore

import (
	"testing"

	"reasonix/internal/base/testenv"
)

func TestSessionOrderWindowAnswersNewestFirstAndWarmsInBackground(t *testing.T) {
	dir := testenv.TempDir(t)
	writeSessions(t, dir, 120)

	first, complete, err := ListSessionOrderWindow(dir, 20)
	if err != nil {
		t.Fatal(err)
	}
	if complete || len(first) != 20 {
		t.Fatalf("first=%d complete=%v, want 20 incomplete", len(first), complete)
	}
	for i := 1; i < len(first); i++ {
		if first[i-1].LastActivityAt.Before(first[i].LastActivityAt) {
			t.Fatalf("window is not newest-first at %d", i)
		}
	}
	full, err := ListSessionOrder(dir)
	if err != nil {
		t.Fatal(err)
	}
	for i := range first {
		if first[i].Path != full[i].Path {
			t.Fatalf("row %d = %s, want %s", i, first[i].Path, full[i].Path)
		}
	}
	again, complete, err := ListSessionOrderWindow(dir, 20)
	if err != nil || !complete || len(again) != 120 {
		t.Fatalf("warmed window=%d complete=%v err=%v", len(again), complete, err)
	}
	infos, complete, err := ListNativeSessionsWindow(dir, 20)
	if err != nil || !complete || len(infos) != 120 {
		t.Fatalf("native window=%d complete=%v err=%v", len(infos), complete, err)
	}
}
