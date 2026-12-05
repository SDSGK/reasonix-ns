package control

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/state/projectwiki"
)

// A wiki whose project moved on tells the model so: the map it was handed is
// still the best one the host has, and saying it is current would be the lie.
func TestStaleWikiBlockSaysSo(t *testing.T) {
	root := testenv.TempDir(t)
	manifest := filepath.Join(root, "go.mod")
	if err := os.WriteFile(manifest, []byte("module demo\n\ngo 1.22\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	facts, err := projectwiki.Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if err := projectwiki.Save(root, facts); err != nil {
		t.Fatalf("save: %v", err)
	}
	if err := os.WriteFile(manifest, []byte("module demo\n\ngo 1.22\n\nrequire example.com/x v1.0.0\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	c := New(Options{WorkspaceRoot: root, InjectProjectWiki: true, Sink: &noticeSink{}})
	defer c.Close()

	input := c.Compose("what changed?")
	if !strings.Contains(input, "<project-wiki>") {
		t.Fatalf("the turn carried no wiki block: %q", input)
	}
	if !strings.Contains(input, "陈旧") {
		t.Fatalf("the block does not say the wiki may be stale: %q", input)
	}
}

// A wiki that still matches its project says nothing about its age, so the
// model is not taught to distrust a map that is current.
func TestFreshWikiBlockSaysNothingAboutStaleness(t *testing.T) {
	root := testenv.TempDir(t)
	if err := os.WriteFile(filepath.Join(root, "go.mod"), []byte("module demo\n\ngo 1.22\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	facts, err := projectwiki.Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if err := projectwiki.Save(root, facts); err != nil {
		t.Fatalf("save: %v", err)
	}

	c := New(Options{WorkspaceRoot: root, InjectProjectWiki: true, Sink: &noticeSink{}})
	defer c.Close()

	if input := c.Compose("what is this?"); !strings.Contains(input, "<project-wiki>") || strings.Contains(input, "陈旧") {
		t.Fatalf("a fresh wiki block = %q", input)
	}
}

// The switch is the whole feature: with the injection off nothing is put in
// front of the model and nothing rewrites the wiki behind the user's back.
func TestWikiSwitchOffDoesNoAutomaticUpdate(t *testing.T) {
	root := testenv.TempDir(t)
	manifest := filepath.Join(root, "go.mod")
	if err := os.WriteFile(manifest, []byte("module demo\n\ngo 1.22\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	facts, err := projectwiki.Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if err := projectwiki.Save(root, facts); err != nil {
		t.Fatalf("save: %v", err)
	}
	before, ok, err := projectwiki.Load(root)
	if err != nil || !ok {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
	if err := os.WriteFile(manifest, []byte("module demo\n\ngo 1.22\n\nrequire example.com/x v1.0.0\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	c := New(Options{WorkspaceRoot: root, InjectProjectWiki: false, Sink: &noticeSink{}})
	defer c.Close()

	for range 3 {
		if input := c.Compose("what changed?"); strings.Contains(input, "project-wiki") {
			t.Fatalf("a switch that is off still injected: %q", input)
		}
	}
	stored, ok, err := projectwiki.Load(root)
	if err != nil || !ok {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
	if stored.Fingerprint != before.Fingerprint || !stored.GeneratedAt.Equal(before.GeneratedAt) {
		t.Fatalf("the wiki was rewritten with the switch off: %+v", stored)
	}
}

// Noting that the project moved on is not a licence to rescan at once: the
// debounce is what keeps a burst of writes from becoming a burst of scans.
func TestWikiIsNotRescannedBeforeTheDebounce(t *testing.T) {
	root := testenv.TempDir(t)
	manifest := filepath.Join(root, "go.mod")
	if err := os.WriteFile(manifest, []byte("module demo\n\ngo 1.22\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	facts, err := projectwiki.Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if err := projectwiki.Save(root, facts); err != nil {
		t.Fatalf("save: %v", err)
	}
	before, ok, err := projectwiki.Load(root)
	if err != nil || !ok {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
	if err := os.WriteFile(manifest, []byte("module demo\n\ngo 1.22\n\nrequire example.com/x v1.0.0\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	c := New(Options{WorkspaceRoot: root, InjectProjectWiki: true, Sink: &noticeSink{}})
	defer c.Close()
	now := time.Now()
	c.wiki.auto = projectwiki.NewAutoRefresh(root, func() time.Time { return now })

	for range 3 {
		c.Compose("what changed?")
	}
	stored, ok, err := projectwiki.Load(root)
	if err != nil || !ok {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
	if stored.Fingerprint != before.Fingerprint {
		t.Fatalf("the wiki was rescanned inside the debounce: %+v", stored)
	}
}

// Once the debounce has elapsed, the turn that finds it spent rescans the
// project, so what the next turn carries is the map the project has now.
func TestWikiIsRescannedOnceTheDebounceElapses(t *testing.T) {
	root := testenv.TempDir(t)
	manifest := filepath.Join(root, "go.mod")
	if err := os.WriteFile(manifest, []byte("module demo\n\ngo 1.22\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	facts, err := projectwiki.Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if err := projectwiki.Save(root, facts); err != nil {
		t.Fatalf("save: %v", err)
	}
	if err := os.WriteFile(manifest, []byte("module demo\n\ngo 1.22\n\nrequire example.com/x v1.0.0\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	c := New(Options{WorkspaceRoot: root, InjectProjectWiki: true, Sink: &noticeSink{}})
	defer c.Close()
	now := time.Now()
	c.wiki.auto = projectwiki.NewAutoRefresh(root, func() time.Time { return now })

	if input := c.Compose("what changed?"); !strings.Contains(input, "陈旧") {
		t.Fatalf("the first turn did not note the stale wiki: %q", input)
	}
	now = now.Add(projectwiki.RefreshDebounce + time.Second)
	if input := c.Compose("and now?"); strings.Contains(input, "陈旧") {
		t.Fatalf("the block still claims staleness after a rescan: %q", input)
	}
	stored, ok, err := projectwiki.Load(root)
	if err != nil || !ok {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
	var added bool
	for _, dep := range stored.Dependencies {
		if dep.Name == "example.com/x" {
			added = true
		}
	}
	if !added {
		t.Fatalf("the rescanned wiki did not learn the new dependency: %+v", stored.Dependencies)
	}
}
