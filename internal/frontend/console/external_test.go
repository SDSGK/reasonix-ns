package console

import (
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

// A directory with a build manifest is a project; a log or data folder is not.
func TestLooksLikeProject(t *testing.T) {
	dir := testenv.TempDir(t)
	if looksLikeProject(dir) {
		t.Fatal("empty dir must not be a project")
	}
	for _, name := range []string{"pom.xml", "package.json", "go.mod"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(""), 0o644); err != nil {
			t.Fatal(err)
		}
		if !looksLikeProject(dir) {
			t.Fatalf("%s should make the dir a project", name)
		}
		if err := os.Remove(filepath.Join(dir, name)); err != nil {
			t.Fatal(err)
		}
	}
}
