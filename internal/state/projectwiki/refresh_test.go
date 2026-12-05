package projectwiki

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/filelock"
	"reasonix/internal/base/testenv"
)

// A wiki is a cache of facts, so the question "did the project move on?" has to
// be answerable without walking the tree again: the fingerprint the scan left
// behind is recomputed from the same inputs and compared.
func TestStaleReportsAProjectThatMovedOn(t *testing.T) {
	root := testenv.TempDir(t)
	write(t, filepath.Join(root, "go.mod"), "module demo\n\ngo 1.22\n")
	facts, err := Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if Stale(root, facts) {
		t.Fatal("a project that has not moved on reads stale")
	}
	write(t, filepath.Join(root, "go.mod"), "module demo\n\ngo 1.22\n\nrequire example.com/x v1.0.0\n")
	if !Stale(root, facts) {
		t.Fatal("a manifest rewritten after the scan does not read stale")
	}
}

// The refresh rebuilds what a scan can rebuild and keeps what it cannot: the
// narrative a model wrote and the conventions memory added are prose nobody
// else can regenerate, so a rescan that dropped them would undo the work of
// every earlier session.
func TestRefreshKeepsWhatTheScanCannotRebuild(t *testing.T) {
	root := testenv.TempDir(t)
	write(t, filepath.Join(root, "package.json"), `{"name":"demo","scripts":{"test":"vitest"}}`)
	write(t, filepath.Join(root, "src", "main.ts"), "export const main = 1;\n")
	facts, err := Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	facts.SetSummary("一个由模型写下的叙述。")
	facts.Conventions = []string{"提交信息用中文"}
	if err := Save(root, facts); err != nil {
		t.Fatalf("save: %v", err)
	}

	write(t, filepath.Join(root, "package.json"), `{"name":"demo","scripts":{"test":"vitest"},"dependencies":{"vue":"^3.5.0"}}`)
	got, ok, err := Refresh(root)
	if err != nil || !ok {
		t.Fatalf("refresh: ok=%v err=%v", ok, err)
	}
	if got.Summary != "一个由模型写下的叙述。" {
		t.Fatalf("summary = %q, want the narrative kept", got.Summary)
	}
	if len(got.Conventions) != 1 || got.Conventions[0] != "提交信息用中文" {
		t.Fatalf("conventions = %v, want them kept", got.Conventions)
	}
	var vue bool
	for _, dep := range got.Dependencies {
		if dep.Name == "vue" {
			vue = true
		}
	}
	if !vue {
		t.Fatalf("dependencies = %+v, want the new one scanned", got.Dependencies)
	}
	if Stale(root, got) {
		t.Fatal("a refreshed wiki still reads stale")
	}
	stored, ok, err := Load(root)
	if err != nil || !ok {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
	if stored.Summary != got.Summary || len(stored.Conventions) != 1 || stored.Fingerprint != got.Fingerprint {
		t.Fatalf("stored = %+v, want what the refresh reported", stored)
	}
}

// A manual regeneration is the user's decision and wins: a background refresh
// that found the wiki locked leaves the file exactly as the manual write left
// it, rather than racing it or waiting to overwrite it.
func TestRefreshLeavesAManualRegenerationAlone(t *testing.T) {
	root := testenv.TempDir(t)
	write(t, filepath.Join(root, "go.mod"), "module demo\n\ngo 1.22\n")
	facts, err := Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if err := Save(root, facts); err != nil {
		t.Fatalf("save: %v", err)
	}
	before, err := os.ReadFile(MetaPath(root))
	if err != nil {
		t.Fatalf("read: %v", err)
	}

	release, err := filelock.TryAcquire(lockPath(root))
	if err != nil {
		t.Fatalf("lock: %v", err)
	}
	defer release()

	if _, ok, err := Refresh(root); ok || err != nil {
		t.Fatalf("refresh: ok=%v err=%v, want it left alone", ok, err)
	}
	after, err := os.ReadFile(MetaPath(root))
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if string(before) != string(after) {
		t.Fatalf("the wiki changed under a manual regeneration:\n%s\n%s", before, after)
	}
}

// A project that never had a wiki is not given one behind the user's back: the
// first map of a project is the manual action's job.
func TestRefreshDoesNotCreateAWiki(t *testing.T) {
	root := testenv.TempDir(t)
	write(t, filepath.Join(root, "package.json"), `{"name":"demo"}`)

	if _, ok, err := Refresh(root); ok || err != nil {
		t.Fatalf("refresh: ok=%v err=%v, want nothing done", ok, err)
	}
	if _, err := os.Stat(MetaPath(root)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("a wiki was written: %v", err)
	}
}

// The debounce keeps a burst of writes from turning into a burst of scans, and
// the interval keeps one long session from rescanning the same tree over and
// over: both are what makes an automatic refresh free enough to ship.
func TestAutoRefreshWaitsForTheDebounceAndTheInterval(t *testing.T) {
	root := testenv.TempDir(t)
	write(t, filepath.Join(root, "go.mod"), "module demo\n\ngo 1.22\n")
	facts, err := Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if err := Save(root, facts); err != nil {
		t.Fatalf("save: %v", err)
	}

	now := time.Unix(1_700_000_000, 0)
	auto := NewAutoRefresh(root, func() time.Time { return now })

	if _, ok, err := auto.Run(); ok || err != nil {
		t.Fatalf("run with nothing noted: ok=%v err=%v", ok, err)
	}
	auto.Note()
	if _, ok, err := auto.Run(); ok || err != nil {
		t.Fatalf("run inside the debounce: ok=%v err=%v", ok, err)
	}
	now = now.Add(RefreshDebounce - time.Second)
	if _, ok, err := auto.Run(); ok || err != nil {
		t.Fatalf("run one second inside the debounce: ok=%v err=%v", ok, err)
	}

	now = now.Add(time.Second)
	write(t, filepath.Join(root, "go.mod"), "module demo\n\ngo 1.22\n\nrequire example.com/x v1.0.0\n")
	if _, ok, err := auto.Run(); !ok || err != nil {
		t.Fatalf("run at the debounce: ok=%v err=%v", ok, err)
	}

	// The next burst is debounced again and then held to the interval.
	auto.Note()
	now = now.Add(RefreshDebounce + time.Second)
	if _, ok, err := auto.Run(); ok || err != nil {
		t.Fatalf("run inside the interval: ok=%v err=%v", ok, err)
	}
	now = now.Add(RefreshInterval)
	if _, ok, err := auto.Run(); !ok || err != nil {
		t.Fatalf("run at the interval: ok=%v err=%v", ok, err)
	}
}

// The block the model reads says so when the map it was handed no longer
// matches the project: an orientation aid that silently lies is worse than one
// that admits its age.
func TestBlockForSaysTheWikiMayBeStale(t *testing.T) {
	facts := Facts{Schema: Schema, ProjectRoot: "/tmp/demo", Generator: "scan/v1", Summary: "a demo"}
	if !strings.Contains(BlockFor(facts, true), "陈旧") {
		t.Fatalf("a stale block does not say so: %q", BlockFor(facts, true))
	}
	if strings.Contains(Block(facts), "陈旧") {
		t.Fatalf("a fresh block claims to be stale: %q", Block(facts))
	}
}
