package projectwiki

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"

	"reasonix/internal/base/testenv"
)

func TestScanReadsTheProjectManifest(t *testing.T) {
	root := testenv.TempDir(t)
	write(t, filepath.Join(root, "package.json"), `{
	  "name": "demo-app",
	  "description": "a demo of the wiki",
	  "scripts": {"dev": "vite", "test": "vitest"},
	  "dependencies": {"vue": "^3.5.0"},
	  "devDependencies": {"vitest": "^2.0.0"}
	}`)
	write(t, filepath.Join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n")
	write(t, filepath.Join(root, "src", "main.ts"), "export const main = 1;\n")

	facts, err := Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if facts.Summary != "a demo of the wiki" {
		t.Fatalf("summary = %q", facts.Summary)
	}
	if len(facts.PackageManagers) != 1 || facts.PackageManagers[0] != "pnpm" {
		t.Fatalf("package managers = %v", facts.PackageManagers)
	}
	if facts.Scripts["dev"] != "vite" || facts.Scripts["test"] != "vitest" {
		t.Fatalf("scripts = %v", facts.Scripts)
	}
	var vue, vitest *Dependency
	for i := range facts.Dependencies {
		switch facts.Dependencies[i].Name {
		case "vue":
			vue = &facts.Dependencies[i]
		case "vitest":
			vitest = &facts.Dependencies[i]
		}
	}
	if vue == nil || vue.Version != "^3.5.0" || vue.Dev {
		t.Fatalf("vue dependency = %+v", vue)
	}
	if vitest == nil || !vitest.Dev {
		t.Fatalf("vitest dependency = %+v", vitest)
	}
	if len(facts.Entrypoints) == 0 || facts.Entrypoints[0] != "src/main.ts" {
		t.Fatalf("entrypoints = %v", facts.Entrypoints)
	}
	if facts.Fingerprint == "" {
		t.Fatal("fingerprint is empty")
	}
}

func TestScanIgnoresBuildOutput(t *testing.T) {
	root := testenv.TempDir(t)
	write(t, filepath.Join(root, "package.json"), `{"name":"demo"}`)
	write(t, filepath.Join(root, "node_modules", "left-pad", "index.js"), "module.exports = 1;\n")

	facts, err := Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	for _, dir := range facts.TopDirs {
		if dir == "node_modules" {
			t.Fatalf("top dirs = %v", facts.TopDirs)
		}
	}
}

func TestSaveAndLoadRoundTrip(t *testing.T) {
	root := testenv.TempDir(t)
	facts := Facts{Schema: Schema, ProjectRoot: root, Generator: "scan/v1", Summary: "kept"}
	if err := Save(root, facts); err != nil {
		t.Fatalf("save: %v", err)
	}
	if _, err := os.Stat(DocPath(root)); err != nil {
		t.Fatalf("doc: %v", err)
	}
	loaded, ok, err := Load(root)
	if err != nil || !ok {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
	if loaded.Summary != "kept" {
		t.Fatalf("summary = %q", loaded.Summary)
	}
}

func TestLoadReportsNoWikiForAnEmptyProject(t *testing.T) {
	if _, ok, err := Load(testenv.TempDir(t)); ok || err != nil {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
}

func TestBlockFitsItsBudget(t *testing.T) {
	facts := Facts{Schema: Schema, ProjectRoot: "/tmp/demo", Generator: "scan/v1"}
	for range 200 {
		facts.Dependencies = append(facts.Dependencies, Dependency{Name: "package-name", Version: "^1.0.0"})
		facts.Conventions = append(facts.Conventions, "a convention that says something")
	}
	block := Block(facts)
	if n := utf8.RuneCountInString(block); n > InjectLimit {
		t.Fatalf("block is %d chars, budget is %d", n, InjectLimit)
	}
	if !strings.Contains(block, "项目: demo") {
		t.Fatalf("block = %q", block)
	}
	// The pointer is a path, so it is written the way this platform writes
	// paths: a separator the reader can hand to a file open.
	if !strings.Contains(block, filepath.Join(DirName, DocName)) {
		t.Fatalf("block does not point at the wiki: %q", block)
	}
}

// A model's narrative is prose for orientation, so it is cut to the budget on a
// character boundary — a cut through a multi-byte character would leave a wiki
// that no reader can open.
func TestSetSummaryCutsAnOverlongNarrativeOnACharacterBoundary(t *testing.T) {
	facts := Facts{Schema: Schema, ProjectRoot: "/tmp/demo", Generator: "scan/v1", Summary: "scanned"}
	facts.SetSummary("  " + strings.Repeat("叙", SummaryLimit+500) + "  ")
	if n := utf8.RuneCountInString(facts.Summary); n != SummaryLimit {
		t.Fatalf("summary is %d chars, budget is %d", n, SummaryLimit)
	}
	if !utf8.ValidString(facts.Summary) {
		t.Fatalf("summary is not valid UTF-8: %q", facts.Summary)
	}
	if !strings.HasPrefix(facts.Summary, "叙") {
		t.Fatalf("summary = %q, want the trimmed text", facts.Summary)
	}
}

// A narrative shorter than the budget is kept whole, and an empty one clears
// the field rather than leaving the scan's sentence behind it.
func TestSetSummaryKeepsAShortNarrativeWhole(t *testing.T) {
	facts := Facts{Summary: "scanned"}
	facts.SetSummary("一个演示项目：Vite + Vue，入口在 src/main.ts。")
	if facts.Summary != "一个演示项目：Vite + Vue，入口在 src/main.ts。" {
		t.Fatalf("summary = %q", facts.Summary)
	}
	facts.SetSummary("   ")
	if facts.Summary != "" {
		t.Fatalf("summary = %q, want it cleared", facts.Summary)
	}
}

func write(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}
