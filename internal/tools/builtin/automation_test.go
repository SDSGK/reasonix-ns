package builtin

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/state/automation"
)

func automationToolForTest(t *testing.T) (automationManage, *automation.Store, string, string) {
	t.Helper()
	home := testenv.TempDir(t)
	t.Setenv("REASONIX_HOME", home)
	workDir := testenv.TempDir(t)
	store := automation.NewStoreAt(testenv.TempDir(t))
	return automationManage{workDir: workDir, state: store}, store, workDir, filepath.Join(home, "automations")
}

func decodeTask(t *testing.T, out string) automation.Task {
	t.Helper()
	var task automation.Task
	if err := json.Unmarshal([]byte(out), &task); err != nil {
		t.Fatalf("decode task %q: %v", out, err)
	}
	return task
}

func TestAutomationManageCreateDefaultsToAutomationsFolder(t *testing.T) {
	tl, store, workDir, autoDir := automationToolForTest(t)
	out := runTool(t, tl, map[string]any{"op": "create", "name": "每日检查", "prompt": "检查构建并汇报"})
	task := decodeTask(t, out)
	if task.ID == "" || !task.Enabled {
		t.Fatalf("created task = %+v", task)
	}
	if task.Repeat != "daily" || task.Time != "09:00" {
		t.Errorf("defaults repeat=%q time=%q, want daily 09:00", task.Repeat, task.Time)
	}
	if task.Scope != autoDir {
		t.Errorf("scope = %q, want the automations folder %q (never the project %q)", task.Scope, autoDir, workDir)
	}
	if info, err := os.Stat(task.Scope); err != nil || !info.IsDir() {
		t.Errorf("default automations folder was not created: %v", err)
	}
	if task.Permission != automation.PermFull || task.Unattended != automation.AutoFirst {
		t.Errorf("permission=%q unattended=%q, want %q/%q", task.Permission, task.Unattended, automation.PermFull, automation.AutoFirst)
	}
	tasks, _, err := store.List()
	if err != nil || len(tasks) != 1 || tasks[0].ID != task.ID {
		t.Fatalf("store tasks=%+v err=%v", tasks, err)
	}
}

func TestAutomationManageCreateHonorsExplicitFields(t *testing.T) {
	tl, _, workDir, _ := automationToolForTest(t)
	other := testenv.TempDir(t)
	out := runTool(t, tl, map[string]any{
		"op": "create", "name": "夜检", "prompt": "跑测试", "repeat": "weekly", "time": "23:30",
		"scope": other, "permission": "ask", "unattended": "stop",
	})
	task := decodeTask(t, out)
	if task.Repeat != "weekly" || task.Time != "23:30" || task.Scope != other {
		t.Errorf("task = %+v, want weekly 23:30 in %q", task, other)
	}
	if task.Permission != automation.PermAsk || task.Unattended != automation.AutoStop {
		t.Errorf("permission=%q unattended=%q, want ask/stop", task.Permission, task.Unattended)
	}

	// A relative scope resolves against the bound workspace, never the process cwd.
	if err := os.Mkdir(filepath.Join(workDir, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	rel := decodeTask(t, runTool(t, tl, map[string]any{
		"op": "create", "name": "子目录", "prompt": "做事", "scope": "sub",
	}))
	if want := filepath.Join(workDir, "sub"); rel.Scope != want {
		t.Errorf("relative scope = %q, want %q", rel.Scope, want)
	}
}

func TestAutomationManageOnceTakesNextClockOccurrence(t *testing.T) {
	tl, _, _, _ := automationToolForTest(t)
	before := time.Now()
	task := decodeTask(t, runTool(t, tl, map[string]any{
		"op": "create", "name": "一次性", "prompt": "只跑一次", "repeat": "once", "time": "09:00",
	}))
	if task.AtUnix <= 0 {
		t.Fatalf("once task AtUnix = %d, want a scheduled timestamp", task.AtUnix)
	}
	at := time.Unix(task.AtUnix, 0)
	if at.Hour() != 9 || at.Minute() != 0 {
		t.Errorf("AtUnix = %v, want 09:00 local", at)
	}
	if at.Before(before.Add(-time.Minute)) {
		t.Errorf("AtUnix = %v, want the next occurrence after %v", at, before)
	}
}

func TestAutomationManageListToggleDeleteUseSharedStore(t *testing.T) {
	tl, store, workDir, _ := automationToolForTest(t)
	// A task added through the store API (what the Studio HTTP handlers call)
	// is visible to the tool, and the tool's changes are visible back.
	direct, err := store.Add(automation.Task{Name: "来自界面", Prompt: "巡检", Repeat: "hourly", Time: "10:00", Scope: workDir})
	if err != nil {
		t.Fatal(err)
	}
	created := decodeTask(t, runTool(t, tl, map[string]any{"op": "create", "name": "来自对话", "prompt": "构建"}))

	var listed struct {
		Tasks []automation.Task `json:"tasks"`
		Count int               `json:"count"`
	}
	if err := json.Unmarshal([]byte(runTool(t, tl, map[string]any{"op": "list"})), &listed); err != nil {
		t.Fatal(err)
	}
	if listed.Count != 2 || len(listed.Tasks) != 2 {
		t.Fatalf("list = %+v, want 2 tasks", listed)
	}

	runTool(t, tl, map[string]any{"op": "toggle", "id": created.ID, "enabled": false})
	tasks, _, err := store.List()
	if err != nil {
		t.Fatal(err)
	}
	for _, task := range tasks {
		if task.ID == created.ID && task.Enabled {
			t.Errorf("toggled task is still enabled: %+v", task)
		}
	}
	runTool(t, tl, map[string]any{"op": "toggle", "id": created.ID, "enabled": true})

	runTool(t, tl, map[string]any{"op": "delete", "id": direct.ID})
	tasks, _, err = store.List()
	if err != nil || len(tasks) != 1 || tasks[0].ID != created.ID {
		t.Fatalf("after delete tasks=%+v err=%v", tasks, err)
	}
}

func TestAutomationManageRejectsBadArgs(t *testing.T) {
	tl, store, _, _ := automationToolForTest(t)
	cases := []struct {
		name string
		args map[string]any
		want string
	}{
		{"missing name", map[string]any{"op": "create", "prompt": "x"}, "name and prompt"},
		{"missing prompt", map[string]any{"op": "create", "name": "x"}, "name and prompt"},
		{"bad repeat", map[string]any{"op": "create", "name": "x", "prompt": "y", "repeat": "monthly"}, "repeat"},
		{"bad time", map[string]any{"op": "create", "name": "x", "prompt": "y", "time": "25:00"}, "time"},
		{"bad permission", map[string]any{"op": "create", "name": "x", "prompt": "y", "permission": "always"}, "permission"},
		{"bad unattended", map[string]any{"op": "create", "name": "x", "prompt": "y", "unattended": "whatever"}, "unattended"},
		{"missing scope directory", map[string]any{"op": "create", "name": "x", "prompt": "y", "scope": filepath.Join(testenv.TempDir(t), "missing")}, "not an existing directory"},
		{"bad op", map[string]any{"op": "run"}, "op must be"},
		{"toggle without enabled", map[string]any{"op": "toggle", "id": "auto-1"}, "needs id"},
		{"toggle without id", map[string]any{"op": "toggle", "enabled": false}, "needs id"},
		{"toggle unknown", map[string]any{"op": "toggle", "id": "auto-404", "enabled": false}, "no automation"},
		{"delete without id", map[string]any{"op": "delete"}, "needs id"},
		{"delete unknown", map[string]any{"op": "delete", "id": "auto-404"}, "no automation"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := tl.Execute(context.Background(), argsJSON(t, tc.args))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error = %v, want containing %q", err, tc.want)
			}
		})
	}
	tasks, _, err := store.List()
	if err != nil || len(tasks) != 0 {
		t.Fatalf("rejected calls must not store tasks: tasks=%+v err=%v", tasks, err)
	}
}

func TestAutomationManageWorkspaceBindsWorkingDirectory(t *testing.T) {
	dir := testenv.TempDir(t)
	tools := (Workspace{Dir: dir}).Tools("automation_manage")
	if len(tools) != 1 || tools[0].Name() != "automation_manage" {
		t.Fatalf("workspace tools = %+v", tools)
	}
	bound, ok := tools[0].(automationManage)
	if !ok {
		t.Fatalf("tool type = %T, want automationManage", tools[0])
	}
	if bound.workDir != dir || bound.state != nil {
		t.Fatalf("bound = workDir %q state %v, want dir %q and the shared store", bound.workDir, bound.state, dir)
	}
	if bound.ReadOnly() {
		t.Fatal("automation_manage mutates host state and must not be ReadOnly")
	}
}
