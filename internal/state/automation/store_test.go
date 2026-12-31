package automation

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
)

func TestDefaultWorkspaceCreatesTheAutomationsFolder(t *testing.T) {
	home := testenv.TempDir(t)
	t.Setenv("REASONIX_HOME", home)
	got, err := DefaultWorkspace()
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(home, "automations")
	if got != want {
		t.Fatalf("DefaultWorkspace = %q, want %q", got, want)
	}
	if info, err := os.Stat(got); err != nil || !info.IsDir() {
		t.Fatalf("automations folder was not created: %v", err)
	}
}

func TestStoreEditReplacesEditableFieldsAndKeepsHistory(t *testing.T) {
	s := &Store{path: filepath.Join(testenv.TempDir(t), "automation.json")}
	task, err := s.Add(Task{Name: "old", Prompt: "do", Repeat: "daily", Time: "09:00", Scope: "/work/a", Permission: PermFull, Unattended: AutoFirst})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Add(task); err != nil {
		t.Fatal(err)
	}
	ex := s.StartExecution(task)
	s.FinishExecution(ex.ID, "succeeded", "ok", "/sessions/x.jsonl")
	edited, err := s.Edit(task.ID, Task{Name: "new", Prompt: "do more", Repeat: "once", Time: "13:00", AtUnix: 1798700000, Scope: "", Permission: PermAsk, Unattended: AutoStop})
	if err != nil {
		t.Fatal(err)
	}
	if edited.ID != task.ID || edited.RunCount != 1 || edited.LastRunAt.IsZero() {
		t.Errorf("identity/history changed: %+v", edited)
	}
	if edited.Name != "new" || edited.Prompt != "do more" || edited.Repeat != "once" || edited.Time != "13:00" || edited.AtUnix != 1798700000 || edited.Scope != "" || edited.Permission != PermAsk || edited.Unattended != AutoStop {
		t.Errorf("edited task = %+v", edited)
	}
	if _, err := s.Edit("auto-missing", Task{Name: "x", Prompt: "y"}); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("Edit missing = %v, want os.ErrNotExist", err)
	}
	if _, err := s.Edit(task.ID, Task{Name: "x", Prompt: "y", Repeat: "monthly"}); err == nil {
		t.Error("Edit accepted an invalid repeat")
	}
}

func TestStoreAddResolvesNextOnceTimeAndValidates(t *testing.T) {
	s := &Store{path: filepath.Join(testenv.TempDir(t), "automation.json")}
	before := time.Now()
	task, err := s.Add(Task{Name: "once", Prompt: "x", Repeat: "once", Time: "09:00"})
	if err != nil {
		t.Fatal(err)
	}
	at := time.Unix(task.AtUnix, 0)
	if at.Hour() != 9 || at.Minute() != 0 || at.Before(before.Add(-time.Minute)) {
		t.Fatalf("once AtUnix = %v, want the next 09:00 local occurrence", at)
	}
	for _, tt := range []struct {
		name string
		task Task
	}{
		{"repeat", Task{Name: "x", Prompt: "y", Repeat: "monthly"}},
		{"time", Task{Name: "x", Prompt: "y", Time: "24:00"}},
		{"name", Task{Prompt: "y"}},
	} {
		if _, err := s.Add(tt.task); err == nil {
			t.Errorf("%s: Add accepted an invalid task", tt.name)
		}
	}
	if err := s.Delete("auto-missing"); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("Delete missing id = %v, want os.ErrNotExist", err)
	}
}
