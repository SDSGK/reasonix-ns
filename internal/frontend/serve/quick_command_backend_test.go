package serve

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/tool"
	"reasonix/internal/frontend/console"
)

func newQuickCommandRuntime(t *testing.T) *kernelConsoleRuntime {
	t.Helper()
	store, err := console.NewStore(testenv.TempDir(t))
	if err != nil {
		t.Fatal(err)
	}
	return &kernelConsoleRuntime{store: store, root: store.Root()}
}

func TestQuickCommandBackendEditsOneWorkspaceWithoutTouchingOthers(t *testing.T) {
	k := newQuickCommandRuntime(t)
	if list, err := k.QuickCommandList("/work/a"); err != nil || len(list) != 0 {
		t.Fatalf("empty list = %+v, %v", list, err)
	}
	port := 5173
	saved := []tool.QuickCommandSpec{{
		ID: "qc-1", Name: "启动项目", TerminalID: "term-2",
		Steps: []tool.QuickCommandStepSpec{
			{ID: "s1", Command: "cd /work/a", TimeoutMs: 8000, OnTimeout: "stop"},
			{ID: "s2", Command: "bun run serve:dev", WaitPort: &port, TimeoutMs: 15000, OnTimeout: "next"},
		},
	}}
	if err := k.QuickCommandSave("/work/a", saved); err != nil {
		t.Fatal(err)
	}
	if err := k.QuickCommandSave("/work/b", []tool.QuickCommandSpec{{ID: "qc-b", Name: "别的", Steps: []tool.QuickCommandStepSpec{{ID: "sb", Command: "ls", TimeoutMs: 8000, OnTimeout: "stop"}}}}); err != nil {
		t.Fatal(err)
	}
	list, err := k.QuickCommandList("/work/a")
	if err != nil || len(list) != 1 || list[0].ID != "qc-1" || list[0].TerminalID != "term-2" || len(list[0].Steps) != 2 {
		t.Fatalf("QuickCommandList = %+v, %v", list, err)
	}
	if list[0].Steps[1].WaitPort == nil || *list[0].Steps[1].WaitPort != 5173 || list[0].Steps[1].OnTimeout != "next" {
		t.Fatalf("step round trip = %+v", list[0].Steps[1])
	}
	table, err := k.LoadQuickCommands()
	if err != nil || len(table) != 2 || len(table["/work/b"]) != 1 || table["/work/b"][0].Name != "别的" {
		t.Fatalf("table after edits = %+v, %v", table, err)
	}
	// The galaxy tool's quick_list read sees the same edits.
	rows, err := k.GalaxyQuickCommands()
	if err != nil || len(rows) != 2 {
		t.Fatalf("GalaxyQuickCommands = %+v, %v", rows, err)
	}
}

func TestConsoleQuickCommandsRoundTripThroughTheWindowRoute(t *testing.T) {
	k := newQuickCommandRuntime(t)
	routes := NewConsoleRoutes(k, "")
	payload := `{"/work/a":[{"id":"qc-1","name":"启动","terminalId":"term-9","steps":[{"id":"s1","command":"npm run dev","waitPort":3000,"timeoutMs":8000,"onTimeout":"stop"}]}]}`
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPut, "/console/quick-commands", bytes.NewBufferString(payload))
	req.Header.Set("content-type", "application/json")
	routes.putQuickCommands(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT status = %d body=%s", rec.Code, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	routes.getQuickCommands(rec, httptest.NewRequest(http.MethodGet, "/console/quick-commands", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET status = %d body=%s", rec.Code, rec.Body.String())
	}
	var table map[string][]console.QuickCommand
	if err := json.Unmarshal(rec.Body.Bytes(), &table); err != nil {
		t.Fatal(err)
	}
	cmds := table["/work/a"]
	if len(cmds) != 1 || cmds[0].Name != "启动" || cmds[0].TerminalID != "term-9" || len(cmds[0].Steps) != 1 || cmds[0].Steps[0].Command != "npm run dev" {
		t.Fatalf("round trip table = %+v", table)
	}
	if !strings.Contains(rec.Body.String(), `"terminalId":"term-9"`) {
		t.Fatalf("GET body dropped terminalId: %s", rec.Body.String())
	}
}
