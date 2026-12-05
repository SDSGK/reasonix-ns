package projectwiki

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// The narrative is what a small model writes about a project: a few lines of
// prose that tell someone opening it for the first time what it is. The model
// answers with this prose and nothing else; the host decides where it goes.
const NarrativeSystem = `You describe a software project to someone opening it for the first time.
Write three to six short sentences of plain prose: what the project does, the stack it is built on, where the code lives, and how it is built and tested.
Use only the facts you are given. Do not invent details.
Answer with the prose only: no headings, no lists, no code fences.`

const (
	// NarrativeFileLimit is how much of one key file the narrator reads.
	// A README can be enormous; the first pages say what the project is.
	NarrativeFileLimit = 1200
	// NarrativeEvidenceLimit is the whole evidence budget: a small request
	// carries a few kilobytes, not a repository.
	NarrativeEvidenceLimit = 6000
	// NarrativeDependencyLimit is how many dependencies the evidence names.
	// The count matters more than the list.
	NarrativeDependencyLimit = 25
)

// NarrativeFiles are the files that say what a project is, read in this order.
var NarrativeFiles = []string{"README.md", "AGENTS.md"}

// NarrativeEvidence renders what the narrator reads: the scan's facts and a few
// key files, cut to a budget one small request can carry.
func NarrativeEvidence(root string, facts Facts) string {
	var b strings.Builder
	name := filepath.Base(facts.ProjectRoot)
	if name == "" || name == "." {
		name = "project"
	}
	fmt.Fprintf(&b, "Project: %s\n", name)
	if facts.ProjectRoot != "" {
		fmt.Fprintf(&b, "Path: %s\n", facts.ProjectRoot)
	}
	if len(facts.Languages) > 0 {
		fmt.Fprintf(&b, "Stack: %s\n", strings.Join(facts.Languages, ", "))
	}
	if len(facts.PackageManagers) > 0 {
		fmt.Fprintf(&b, "Package managers: %s\n", strings.Join(facts.PackageManagers, ", "))
	}
	if len(facts.Entrypoints) > 0 {
		fmt.Fprintf(&b, "Entrypoints: %s\n", strings.Join(facts.Entrypoints, ", "))
	}
	if len(facts.TopDirs) > 0 {
		fmt.Fprintf(&b, "Top directories: %s\n", strings.Join(facts.TopDirs, ", "))
	}
	if len(facts.KeyPaths) > 0 {
		fmt.Fprintf(&b, "Key paths: %s\n", strings.Join(facts.KeyPaths, ", "))
	}
	if len(facts.Dependencies) > 0 {
		names := make([]string, 0, len(facts.Dependencies))
		for i, dep := range facts.Dependencies {
			if i >= NarrativeDependencyLimit {
				break
			}
			names = append(names, dep.Name)
		}
		fmt.Fprintf(&b, "Dependencies: %s\n", strings.Join(names, ", "))
	}
	if len(facts.Scripts) > 0 {
		names := make([]string, 0, len(facts.Scripts))
		for _, name := range []string{"dev", "start", "build", "test", "lint", "run"} {
			if cmd, ok := facts.Scripts[name]; ok {
				names = append(names, name+"="+cmd)
			}
		}
		if len(names) > 0 {
			fmt.Fprintf(&b, "Build and test: %s\n", strings.Join(names, ", "))
		}
	}
	if len(facts.Conventions) > 0 {
		fmt.Fprintf(&b, "Conventions: %s\n", strings.Join(facts.Conventions, "; "))
	}
	for _, file := range NarrativeFiles {
		text := readExcerpt(filepath.Join(root, file), NarrativeFileLimit)
		if text == "" {
			continue
		}
		fmt.Fprintf(&b, "\n%s:\n%s\n", file, text)
	}
	if desc := packageDescription(root); desc != "" {
		fmt.Fprintf(&b, "\npackage.json description: %s\n", desc)
	}
	return cutRunes(b.String(), NarrativeEvidenceLimit)
}

// NarrativeSummary turns the narrator's answer into the prose the wiki keeps:
// no code fences, no quotes around it, and nothing past the summary budget.
func NarrativeSummary(answer string) string {
	text := strings.TrimSpace(answer)
	if text == "" {
		return ""
	}
	if strings.HasPrefix(text, "```") {
		if end := strings.Index(text[3:], "```"); end >= 0 {
			text = strings.TrimSpace(text[3 : 3+end])
		}
	}
	text = strings.TrimSpace(text)
	if len(text) >= 2 {
		first, last := text[0], text[len(text)-1]
		if (first == '"' && last == '"') || (first == '\'' && last == '\'') {
			text = strings.TrimSpace(text[1 : len(text)-1])
		}
	}
	return cutRunes(strings.TrimSpace(text), SummaryLimit)
}

// readExcerpt reads the head of a file, cut on a character boundary.
func readExcerpt(path string, limit int) string {
	data, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return cutRunes(strings.TrimSpace(string(data)), limit)
}

// packageDescription reads the one line of package.json that says what the
// project is.
func packageDescription(root string) string {
	data, err := os.ReadFile(filepath.Join(root, "package.json"))
	if err != nil {
		return ""
	}
	var doc struct {
		Description string `json:"description"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		return ""
	}
	return cutRunes(strings.TrimSpace(doc.Description), 300)
}
