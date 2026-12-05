package control

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/state/projectwiki"
)

// A project with no wiki is not given one behind the person's back: writing
// the wiki's directory into their workspace is a write, and reading a project
// writes nothing into it.
func TestAProjectWithNoWikiIsLeftAlone(t *testing.T) {
	root := testenv.TempDir(t)
	if err := os.WriteFile(filepath.Join(root, "go.mod"), []byte("module demo\n\ngo 1.22\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	m := newProjectWikiManager(root, true)

	if block := m.owedBlock(); block != "" {
		t.Fatalf("a project with no wiki handed over a block: %q", block)
	}
	time.Sleep(200 * time.Millisecond)
	if _, err := os.Stat(projectwiki.Dir(root)); err == nil {
		t.Fatal("reading a project wrote a wiki directory into it")
	}
	if _, ok, err := projectwiki.Load(root); err == nil && ok {
		t.Fatal("reading a project wrote a wiki into it")
	}
}

// The switch that turns the injection off also turns the refresh off: a
// project nobody asked about is not scanned behind their back.
func TestTheSwitchStopsTheRefresh(t *testing.T) {
	root := testenv.TempDir(t)
	facts, err := projectwiki.Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if err := projectwiki.Save(root, facts); err != nil {
		t.Fatalf("save: %v", err)
	}
	m := newProjectWikiManager(root, false)

	if block := m.owedBlock(); block != "" {
		t.Fatalf("a switched-off project handed over a block: %q", block)
	}
	time.Sleep(200 * time.Millisecond)
	before, _, err := projectwiki.Load(root)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	after, _, err := projectwiki.Load(root)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if after.GeneratedAt != before.GeneratedAt {
		t.Fatal("a switched-off project had its wiki rewritten")
	}
}

// A project that already has a wiki hands it over, and keeps it.
func TestAProjectWithAWikiHandsItOver(t *testing.T) {
	root := testenv.TempDir(t)
	facts, err := projectwiki.Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if err := projectwiki.Save(root, facts); err != nil {
		t.Fatalf("save: %v", err)
	}
	m := newProjectWikiManager(root, true)

	if block := m.owedBlock(); block == "" {
		t.Fatal("a project with a wiki handed over nothing")
	}
	before, _, err := projectwiki.Load(root)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	time.Sleep(200 * time.Millisecond)
	after, _, err := projectwiki.Load(root)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if after.GeneratedAt != before.GeneratedAt {
		t.Fatal("the wiki of a project that had one was rewritten")
	}
}
