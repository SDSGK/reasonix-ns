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
