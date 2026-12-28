package serve

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
)

func TestProgressiveTreeAnswersNativeWindowThenWarmsTheRest(t *testing.T) {
	t.Setenv("REASONIX_HOME", testenv.TempDir(t))
	root := testenv.TempDir(t)
	seedAged(t, root, 120)
	h := NewHub(HubOptions{})
	t.Cleanup(h.Shutdown)
	hubRuntime(t, h, root)

	frames, stop := h.changes.Subscribe()
	defer stop()
	w := httptest.NewRecorder()
	h.tree(w, httptest.NewRequest(http.MethodGet, "/tree?progressive=1&limit=20", nil))
	var first []treeWorkspace
	if err := json.Unmarshal(w.Body.Bytes(), &first); err != nil {
		t.Fatal(err)
	}
	if len(first) != 1 || len(first[0].Sessions) != 20 {
		t.Fatalf("first tree=%+v", first)
	}
	if first[0].CountsComplete == nil || *first[0].CountsComplete {
		t.Fatalf("first tree should report incomplete counts: %+v", first[0])
	}
	if first[0].ListingState != "indexing" {
		t.Fatalf("listing state=%q, want indexing", first[0].ListingState)
	}
	deadline := time.NewTimer(5 * time.Second)
	defer deadline.Stop()
	for {
		select {
		case <-frames:
		case <-deadline.C:
			t.Fatal("background session index did not report completion")
		}
		w = httptest.NewRecorder()
		h.tree(w, httptest.NewRequest(http.MethodGet, "/tree?progressive=1&limit=20", nil))
		var done []treeWorkspace
		if err := json.Unmarshal(w.Body.Bytes(), &done); err != nil {
			t.Fatal(err)
		}
		if done[0].CountsComplete != nil && *done[0].CountsComplete {
			if done[0].Total != 120 || len(done[0].Sessions) != 20 {
				t.Fatalf("warmed tree=%+v", done[0])
			}
			return
		}
	}
}
