package serve

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/session/control"
)

type busyController struct{ control.SessionAPI }

func (busyController) RuntimeStatus() control.RuntimeStatus {
	return control.RuntimeStatus{Running: true}
}

// Extra write folders added while a turn is running must be saved immediately
// and queued for a rebuild when the turn settles, not refused until restart.
func TestBusyWorkspaceRootEditSavesAndDefersRebuild(t *testing.T) {
	workspace, extra := testenv.TempDir(t), tempAside(t)()
	s := newProviderEditServer(t, workspace)
	s.AllowProviderEdit()
	srv := httptest.NewServer(operatorHandler(s))
	defer srv.Close()

	s.mu.Lock()
	s.ctrl = busyController{s.ctrl}
	s.mu.Unlock()
	defer s.setPending(false)

	resp := postProvider(t, srv.URL, "/workspace/roots", `{"path":`+quote(extra)+`}`)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("add during a running turn = %d, want 200", resp.StatusCode)
	}
	if !s.pending() {
		t.Fatal("the grant was saved without scheduling a deferred rebuild")
	}
	// Saving the same grant through the permission route also defers instead
	// of demanding a restart.
	s.setPending(false)
	resp2 := postProvider(t, srv.URL, "/permissions", `{"mode":"ask","allow":[],"ask":[],"deny":[]}`)
	defer resp2.Body.Close()
	if resp2.StatusCode != http.StatusOK {
		t.Fatalf("save permissions during a running turn = %d, want 200", resp2.StatusCode)
	}
	if !s.pending() {
		t.Fatal("permission edit did not schedule a deferred rebuild")
	}
}
