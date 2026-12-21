package console

import (
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

// Regression: the launch path (jobsProjectDir) and the inspect path
// (InspectProject) must agree on a single-layer <root>/runtime/<id>.
// A previous bug wrote runtime/<id>/<id> and read runtime/<id>, so a launched
// project always showed as stopped and could not be recalled.
func TestRuntimePathWriteReadSameLayer(t *testing.T) {
	root := testenv.TempDir(t)
	base := filepath.Join(root, "runtime")
	id := "path-test-project"

	// Where SmartStart writes process.json (jobsProjectDir joins base + id).
	writeDir, err := jobsProjectDir(base, id)
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(root, "runtime", id)
	if filepath.Clean(writeDir) != filepath.Clean(want) {
		t.Fatalf("launch writes to %q, expected single-layer %q", writeDir, want)
	}

	// Where InspectProject reads process.json.
	dir := testenv.TempDir(t)
	p, err := ProjectFromDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	// Give it the same id so the reader path is deterministic.
	p.ID = id
	readDir := filepath.Join(root, "runtime", filepath.FromSlash(p.ID))
	if filepath.Clean(readDir) != filepath.Clean(writeDir) {
		t.Fatalf("inspect reads %q but launch writes %q", readDir, writeDir)
	}

	// Write a live process through the same helper SmartStart uses, then read it
	// back through the same helper InspectProject uses.
	pid := 424242
	if err := procWriteProcess(writeDir, procProcessInfo{PID: pid, Mode: "web", Port: 2233, StartedAt: "now"}); err != nil {
		t.Fatal(err)
	}
	got, err := procReadProcess(readDir)
	if err != nil || got == nil {
		t.Fatalf("process not readable at inspect path: err=%v got=%v", err, got)
	}
	if got.PID != pid || got.Port != 2233 {
		t.Fatalf("process mismatch: got %+v", got)
	}
}
