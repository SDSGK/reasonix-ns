package builtin

import (
	"encoding/json"
	"strings"
	"testing"

	"reasonix/internal/contract/tool"
)

type memQuickBackend struct {
	byRoot map[string][]tool.QuickCommandSpec
	saved  int
}

func (m *memQuickBackend) QuickCommandList(root string) ([]tool.QuickCommandSpec, error) {
	out := make([]tool.QuickCommandSpec, len(m.byRoot[root]))
	copy(out, m.byRoot[root])
	return out, nil
}

func (m *memQuickBackend) QuickCommandSave(root string, cmds []tool.QuickCommandSpec) error {
	if m.byRoot == nil {
		m.byRoot = map[string][]tool.QuickCommandSpec{}
	}
	m.byRoot[root] = cmds
	m.saved++
	return nil
}

func quickCommandToolForTest() (quickCommandManage, *memQuickBackend) {
	b := &memQuickBackend{byRoot: map[string][]tool.QuickCommandSpec{}}
	return quickCommandManage{workDir: "/work/app", backend: b}, b
}

func decodeQuickCommand(t *testing.T, out string) tool.QuickCommandSpec {
	t.Helper()
	var cmd tool.QuickCommandSpec
	if err := json.Unmarshal([]byte(out), &cmd); err != nil {
		t.Fatalf("decode quick command %q: %v", out, err)
	}
	return cmd
}

func TestQuickCommandManageCreatesAndListsForTheWorkspace(t *testing.T) {
	tl, backend := quickCommandToolForTest()
	out := runTool(t, tl, map[string]any{
		"op": "create", "name": "启动项目",
		"steps": []map[string]any{
			{"command": "cd /work/app"},
			{"command": "bun run serve:dev", "waitPort": 5173, "timeoutMs": 15000, "onTimeout": "next"},
		},
	})
	cmd := decodeQuickCommand(t, out)
	if cmd.ID == "" || cmd.Name != "启动项目" || len(cmd.Steps) != 2 {
		t.Fatalf("created command = %+v", cmd)
	}
	if cmd.Steps[0].Command != "cd /work/app" || cmd.Steps[0].TimeoutMs != 8000 || cmd.Steps[0].OnTimeout != "stop" || cmd.Steps[0].WaitPort != nil {
		t.Fatalf("first step defaults = %+v", cmd.Steps[0])
	}
	if cmd.Steps[1].WaitPort == nil || *cmd.Steps[1].WaitPort != 5173 || cmd.Steps[1].TimeoutMs != 15000 || cmd.Steps[1].OnTimeout != "next" {
		t.Fatalf("second step = %+v", cmd.Steps[1])
	}
	if cmd.Steps[0].ID == "" || cmd.Steps[0].ID == cmd.Steps[1].ID {
		t.Fatalf("step ids = %q, %q", cmd.Steps[0].ID, cmd.Steps[1].ID)
	}
	if got := backend.byRoot["/work/app"]; len(got) != 1 || got[0].ID != cmd.ID {
		t.Fatalf("saved for workspace = %+v", got)
	}

	var listed struct {
		Root     string                  `json:"root"`
		Commands []tool.QuickCommandSpec `json:"commands"`
		Count    int                     `json:"count"`
	}
	if err := json.Unmarshal([]byte(runTool(t, tl, map[string]any{"op": "list"})), &listed); err != nil {
		t.Fatal(err)
	}
	if listed.Root != "/work/app" || listed.Count != 1 || listed.Commands[0].Name != "启动项目" {
		t.Fatalf("list = %+v", listed)
	}
	// The stored steps are what the workbench panel renders; the listing carries them whole.
	if len(listed.Commands[0].Steps) != 2 || listed.Commands[0].Steps[1].Command != "bun run serve:dev" {
		t.Fatalf("listed steps = %+v", listed.Commands[0].Steps)
	}
}

func TestQuickCommandManageUpdatesAndDeletesById(t *testing.T) {
	tl, backend := quickCommandToolForTest()
	created := decodeQuickCommand(t, runTool(t, tl, map[string]any{
		"op": "create", "name": "启动", "steps": []map[string]any{{"command": "npm run dev"}},
	}))
	// A terminal the person picked by hand survives a model edit.
	backend.byRoot["/work/app"][0].TerminalID = "term-2"

	renamed := decodeQuickCommand(t, runTool(t, tl, map[string]any{"op": "update", "id": created.ID, "name": "启动前端"}))
	if renamed.ID != created.ID || renamed.Name != "启动前端" || len(renamed.Steps) != 1 || renamed.Steps[0].Command != "npm run dev" || renamed.TerminalID != "term-2" {
		t.Fatalf("rename result = %+v", renamed)
	}
	replaced := decodeQuickCommand(t, runTool(t, tl, map[string]any{
		"op": "update", "id": created.ID,
		"steps": []map[string]any{{"command": "cd /work/app"}, {"command": "bun run serve:dev"}},
	}))
	if replaced.Name != "启动前端" || len(replaced.Steps) != 2 || replaced.Steps[0].Command != "cd /work/app" || replaced.TerminalID != "term-2" {
		t.Fatalf("step replace result = %+v", replaced)
	}
	if len(backend.byRoot["/work/app"]) != 1 {
		t.Fatalf("update should keep one command, got %+v", backend.byRoot["/work/app"])
	}

	out := runTool(t, tl, map[string]any{"op": "delete", "id": created.ID})
	if !strings.Contains(out, `"deleted":true`) {
		t.Fatalf("delete result = %s", out)
	}
	if got := backend.byRoot["/work/app"]; len(got) != 0 {
		t.Fatalf("after delete saved = %+v", got)
	}
}

func TestQuickCommandManageRejectsBadArguments(t *testing.T) {
	tl, backend := quickCommandToolForTest()
	created := decodeQuickCommand(t, runTool(t, tl, map[string]any{
		"op": "create", "name": "启动", "steps": []map[string]any{{"command": "npm run dev"}},
	}))
	bad := []map[string]any{
		{"op": "bogus"},
		{"op": "create", "steps": []map[string]any{{"command": "x"}}},
		{"op": "create", "name": "x"},
		{"op": "create", "name": "x", "steps": []map[string]any{}},
		{"op": "create", "name": "x", "steps": []map[string]any{{"command": "  "}}},
		{"op": "create", "name": "x", "steps": []map[string]any{{"command": "y", "onTimeout": "retry"}}},
		{"op": "create", "name": "x", "steps": []map[string]any{{"command": "y", "waitPort": 70000}}},
		{"op": "update", "name": "x"},
		{"op": "update", "id": created.ID},
		{"op": "update", "id": "qc-missing", "name": "x"},
		{"op": "update", "id": created.ID, "steps": []map[string]any{}},
		{"op": "delete"},
		{"op": "delete", "id": "qc-missing"},
	}
	for _, args := range bad {
		if out, err := tl.Execute(t.Context(), argsJSON(t, args)); err == nil {
			t.Errorf("args %v succeeded: %s", args, out)
		}
	}
	if len(backend.byRoot["/work/app"]) != 1 {
		t.Fatalf("rejected calls must not change the saved commands: %+v", backend.byRoot["/work/app"])
	}
}

func TestQuickCommandManageNeedsAStudioBackend(t *testing.T) {
	for _, tl := range []quickCommandManage{{workDir: "/work/app"}, {backend: &memQuickBackend{}}} {
		_, err := tl.Execute(t.Context(), argsJSON(t, map[string]any{"op": "list"}))
		if err == nil || !strings.Contains(err.Error(), "quick_command.unavailable") {
			t.Fatalf("Execute(%+v) = %v, want an unavailable refusal", tl, err)
		}
	}
}

func TestQuickCommandManageWorkspaceBindsTheBackend(t *testing.T) {
	b := &memQuickBackend{}
	tools := (Workspace{Dir: "/work/app", QuickCommands: b}).Tools("quick_command_manage")
	if len(tools) != 1 {
		t.Fatalf("tools = %+v", tools)
	}
	bound, ok := tools[0].(quickCommandManage)
	if !ok || bound.workDir != "/work/app" || bound.backend != b || bound.ReadOnly() {
		t.Fatalf("bound tool = %#v", tools[0])
	}
}
