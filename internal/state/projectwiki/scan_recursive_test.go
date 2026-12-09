package projectwiki

import (
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

// A workspace often holds its projects one level down. Reading only the root
// found nothing in a tree like that, and the wiki then said the project had
// no stack at all - the manifest, the languages and the dependencies were all
// empty while the tree plainly showed a project.
func TestScanFindsManifestsOneLevelDown(t *testing.T) {
	root := testenv.TempDir(t)
	write(t, filepath.Join(root, "backend", "go.mod"), "module demo/backend\n\ngo 1.25\n")
	write(t, filepath.Join(root, "frontend", "package.json"), `{
	  "name": "demo-frontend",
	  "dependencies": {"vue": "^3.5.0"}
	}`)
	write(t, filepath.Join(root, "frontend", "src", "main.ts"), "export const main = 1;\n")
	write(t, filepath.Join(root, "backend", "main.go"), "package main\n")

	facts, err := Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if !has(facts.Languages, "Go") {
		t.Fatalf("languages = %v, want Go", facts.Languages)
	}
	if !has(facts.Languages, "TypeScript") {
		t.Fatalf("languages = %v, want TypeScript", facts.Languages)
	}
	if len(facts.Dependencies) == 0 {
		t.Fatalf("dependencies are empty: %+v", facts)
	}
}

// A project that has a manifest of its own keeps its own reading. Guessing
// into a tree that answered is how a scan starts reporting a neighbour's
// stack as its own.
func TestScanDoesNotLookPastARootThatAnswered(t *testing.T) {
	root := testenv.TempDir(t)
	write(t, filepath.Join(root, "package.json"), `{"name": "the-root", "dependencies": {"vue": "^3.5.0"}}`)
	write(t, filepath.Join(root, "neighbour", "go.mod"), "module demo/neighbour\n")

	facts, err := Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	for _, dep := range facts.Dependencies {
		if dep.Name == "vue" {
			continue
		}
		t.Fatalf("the root's own reading took a neighbour's dependency: %+v", facts.Dependencies)
	}
	if has(facts.SourceEvidence, "go.mod") {
		t.Fatalf("the root answered, so no subdirectory was read: %v", facts.SourceEvidence)
	}
}

// One deep subtree must not spend what the others have left. The budget
// belonged to the whole tree, so a vendored tree counted first and the rest
// of the workspace was counted as nothing - and the files that were too deep
// to be counted spent the budget on their way past.
func TestScanCountsEveryDirectoryWithABudgetOfItsOwn(t *testing.T) {
	root := testenv.TempDir(t)
	// A deep tree: many files, all past the depth the scan reads.
	for i := 0; i < 200; i++ {
		write(t, filepath.Join(root, "vendor", "deep", "pkg", "file.ts"), "export const x = 1;\n")
	}
	// A shallow project beside it, with few files and a different language.
	write(t, filepath.Join(root, "app", "main.go"), "package main\n")
	write(t, filepath.Join(root, "app", "helper.go"), "package main\n")

	facts, err := Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if !has(facts.Languages, "Go") {
		t.Fatalf("languages = %v, want Go - a deep tree spent the whole budget", facts.Languages)
	}
}

// has reports whether a list holds a value.
func has(list []string, want string) bool {
	for _, v := range list {
		if v == want {
			return true
		}
	}
	return false
}
