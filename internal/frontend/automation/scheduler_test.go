package automation

import (
	"context"
	"path/filepath"

	"reasonix/internal/base/testenv"
	"testing"
	"time"
)

func TestDueRespectsClockAndLastRun(t *testing.T) {
	base := time.Date(2026, 12, 30, 9, 3, 0, 0, time.Local)
	daily := Task{Enabled: true, Repeat: "daily", Time: "09:00"}
	if !due(daily, base, time.Time{}) {
		t.Fatal("a daily 09:00 task is due at 09:03 on first check")
	}
	if due(daily, base, time.Date(2026, 12, 30, 9, 0, 0, 0, time.Local)) {
		t.Fatal("a task already run at this slot must not run twice")
	}
	if due(daily, base.Add(20*time.Minute), time.Time{}) {
		t.Fatal("a missed slot past the grace window must be skipped")
	}
	once := Task{Enabled: true, Repeat: "once", AtUnix: time.Date(2026, 12, 30, 9, 0, 0, 0, time.Local).Unix()}
	if !due(once, base, time.Time{}) {
		t.Fatal("a due one-shot task must fire")
	}
	if due(once, base, base.Add(-time.Minute)) {
		t.Fatal("a completed one-shot task must not fire again")
	}
}

func TestStoreKeepsExecutionsAfterDelete(t *testing.T) {
	s := &Store{path: filepath.Join(testenv.TempDir(t), "automation.json")}
	task, err := s.Add(Task{Name: "nightly", Prompt: "check builds", Repeat: "daily", Time: "23:00"})
	if err != nil {
		t.Fatal(err)
	}
	if task.Permission != PermFull || task.Unattended != AutoFirst || !task.Enabled {
		t.Fatalf("defaults = %+v", task)
	}
	ex := s.StartExecution(task)
	s.FinishExecution(ex.ID, "succeeded", "all green", "/tmp/session.jsonl")
	tasks, runs, err := s.List()
	if err != nil || len(tasks) != 1 || len(runs) != 1 || tasks[0].RunCount != 1 {
		t.Fatalf("after run: tasks=%d runs=%d err=%v", len(tasks), len(runs), err)
	}
	if runs[0].SessionPath != "/tmp/session.jsonl" || runs[0].Status != "succeeded" {
		t.Fatalf("execution = %+v", runs[0])
	}
	if err := s.Delete(task.ID); err != nil {
		t.Fatal(err)
	}
	tasks, runs, err = s.List()
	if err != nil || len(tasks) != 0 || len(runs) != 1 {
		t.Fatalf("history must survive delete: tasks=%d runs=%d err=%v", len(tasks), len(runs), err)
	}
}

// The production scheduler leaves Now nil to use the wall clock; a tick must
// never dereference that nil function.
func TestTickWithNilClockDoesNotPanic(t *testing.T) {
	s := &Scheduler{Store: &Store{path: filepath.Join(testenv.TempDir(t), "automation.json")}}
	s.Tick(context.Background())
}
