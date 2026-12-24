package agent

import (
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

func TestChangedGitPathsAndScratchFilter(t *testing.T) {
	before := gitStatusSnapshot{"src/a.go": " M", "old.txt": "??"}
	after := gitStatusSnapshot{"src/a.go": " M", "src/b.go": "??", "new.txt": "??"}
	got := changedGitPaths(before, after)
	if len(got) != 3 || got[0] != "new.txt" || got[1] != "old.txt" || got[2] != "src/b.go" {
		t.Fatalf("changed paths = %v", got)
	}
	for _, scratch := range []string{
		"$TMPDIR/probe.py", "${TMPDIR}/probe.py", "%TEMP%\\run.bat",
		"/var/folders/xx/T/reasonix-session-tmp-123/check.py",
		"/tmp/gen.js", "C:\\Users\\me\\AppData\\Local\\Temp\\gen.js",
	} {
		if !isSessionScratch(scratch) {
			t.Fatalf("%q should be scratch", scratch)
		}
	}
	for _, real := range []string{"src/a.go", "src/tempfile.go", "docs/TEMP.md"} {
		if isSessionScratch(real) {
			t.Fatalf("%q must not be scratch", real)
		}
	}
}

func TestBashDeliveriesRecordsProjectFileDiffs(t *testing.T) {
	root := testenv.TempDir(t)
	if err := os.MkdirAll(filepath.Join(root, "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "src", "a.go"), []byte("package main\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	changes := newSessionChanges(root)
	changes.captureBaseline([]string{"src/a.go"})
	if err := os.WriteFile(filepath.Join(root, "src", "a.go"), []byte("package main\nfunc main() {}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "src", "b.go"), []byte("package main\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	files := bashDeliveries(changes, gitStatusSnapshot{}, []string{"src/a.go", "src/b.go", "$TMPDIR/probe.py"})
	if len(files) != 2 || files[0].Path != "src/a.go" || files[1].Path != "src/b.go" {
		t.Fatalf("bash deliveries = %+v", files)
	}
	if files[0].Added != 1 || files[0].Diff == "" {
		t.Fatalf("missing diff for edited file: %+v", files[0])
	}
	if files[1].Added != 1 || files[1].Diff == "" {
		t.Fatalf("new file record = %+v", files[1])
	}
}
