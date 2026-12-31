package serve

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/frontend/schedulerun"
	"reasonix/internal/state/automation"
	"reasonix/internal/state/sessionstore"
)

func isolateAutomations(t *testing.T) {
	t.Helper()
	oldDefault, oldRunner := automation.Default, autoRunner
	automation.Default = automation.NewStoreAt(testenv.TempDir(t))
	autoRunner = &schedulerun.AutoRunner{Store: automation.Default}
	t.Cleanup(func() { automation.Default, autoRunner = oldDefault, oldRunner })
}

// The automation board names the folder tasks run in when no project scope is
// chosen, and makes sure that folder exists before a UI or setup chat opens it.
func TestAutomationsBoardCarriesTheAutomationsWorkspace(t *testing.T) {
	isolateAutomations(t)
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

func TestSessionApprovalModePrefersTheSessionsOwnRecord(t *testing.T) {
	path := filepath.Join(testenv.TempDir(t), "run.jsonl")
	if got := sessionApprovalMode(path, "auto"); got != "auto" {
		t.Fatalf("unrecorded session = %q, want the window fallback", got)
	}
	if err := sessionstore.SetSessionApprovalMode(path, "yolo"); err != nil {
		t.Fatal(err)
	}
	if got := sessionApprovalMode(path, "auto"); got != "yolo" {
		t.Fatalf("saved mode = %q, want yolo", got)
	}
}

func TestAnAutomationCanBeEditedThroughTheApi(t *testing.T) {
	isolateAutomations(t)
	s := newProviderEditServer(t)
	s.AllowProviderEdit()
	srv := httptest.NewServer(operatorHandler(s))
	defer srv.Close()

	status, raw := postSide(t, srv.URL+"/automations", map[string]any{
		"name": "old", "prompt": "do", "repeat": "daily", "time": "09:00", "scope": "/work/a", "permission": "yolo", "unattended": "default-first",
	})
	if status != http.StatusOK {
		t.Fatalf("create = %d %s", status, raw)
	}
	var created map[string]any
	mustDecode(t, []byte(raw), &created)
	id, _ := created["id"].(string)
	status, raw = postSide(t, srv.URL+"/automations/"+id+"/update", map[string]any{
		"name": "new", "prompt": "do more", "repeat": "weekly", "time": "23:30", "scope": "", "permission": "ask", "unattended": "stop",
	})
	if status != http.StatusOK || !strings.Contains(string(raw), `"name":"new"`) || !strings.Contains(string(raw), `"permission":"ask"`) {
		t.Fatalf("update = %d %s", status, raw)
	}
	board := readJSON[map[string]any](t, srv.URL, "/automations")
	tasks, _ := board["tasks"].([]any)
	if len(tasks) != 1 {
		t.Fatalf("tasks = %+v", board["tasks"])
	}
	first, _ := tasks[0].(map[string]any)
	if first["name"] != "new" || first["scope"] != "" || first["repeat"] != "weekly" {
		t.Fatalf("edited task = %+v", first)
	}
	if status, _ := postSide(t, srv.URL+"/automations/auto-404/update", map[string]any{"name": "x", "prompt": "y"}); status != http.StatusNotFound {
		t.Fatalf("missing update = %d, want 404", status)
	}
}
