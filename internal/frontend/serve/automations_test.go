package serve

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// The automation board names the folder tasks run in when no project scope is
// chosen, and makes sure that folder exists before a UI or setup chat opens it.
func TestAutomationsBoardCarriesTheAutomationsWorkspace(t *testing.T) {
	s := newProviderEditServer(t)
	s.AllowProviderEdit()
	srv := httptest.NewServer(operatorHandler(s))
	defer srv.Close()

	got := readJSON[map[string]any](t, srv.URL, "/automations")
	ws, _ := got["workspace"].(string)
	want := filepath.Join(os.Getenv("REASONIX_HOME"), "automations")
	if ws != want {
		t.Fatalf("automations workspace = %q, want %q", ws, want)
	}
	if info, err := os.Stat(ws); err != nil || !info.IsDir() {
		t.Fatalf("automations workspace was not created: %v", err)
	}
}
