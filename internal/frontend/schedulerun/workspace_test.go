package schedulerun

import (
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/tool"
	"reasonix/internal/state/automation"
	"reasonix/internal/state/schedule"
)

func TestAutomationWithoutScopeRunsInTheAutomationsFolder(t *testing.T) {
	home := testenv.TempDir(t)
	t.Setenv("REASONIX_HOME", home)
	got, err := runWorkspace(automation.Task{})
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(home, "automations")
	if got != want {
		t.Fatalf("runWorkspace(empty scope) = %q, want the automations folder %q", got, want)
	}
	if info, err := os.Stat(got); err != nil || !info.IsDir() {
		t.Fatalf("automations folder was not created: %v", err)
	}
	explicit := testenv.TempDir(t)
	if got, err := runWorkspace(automation.Task{Scope: explicit}); err != nil || got != explicit {
		t.Fatalf("runWorkspace(explicit scope) = %q, %v; want %q", got, err, explicit)
	}
}

func TestScheduleOverAGoneWorkspaceReportsTheSharedRootMissingCause(t *testing.T) {
	gone := filepath.Join(testenv.TempDir(t), "project")
	run := &scheduleRun{sc: schedule.Schedule{Target: schedule.Target{Workspace: gone}}}
	if _, code := run.workspace(); code != tool.CodeRootMissing {
		t.Fatalf("a schedule whose workspace is gone reported %q, want the one shared cause %q", code, tool.CodeRootMissing)
	}
}
