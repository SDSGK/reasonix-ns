package projectwiki

import (
	"context"
	"errors"
	"os"
	"strings"
	"time"

	"reasonix/internal/base/filelock"
)

// ErrNoWiki says the project has no wiki to write into. A caller that wanted
// to add prose to a wiki that was never generated learns this instead of
// creating one behind the user's back.
var ErrNoWiki = errors.New("projectwiki: the project has no wiki")

// Ensure creates the project's wiki when it has none and reports whether it
// created it. The scan is the host's own reading of the tree — it reads files
// and runs nothing, so a project cannot answer back. Generation happens under
// the wiki's lock, so a background fill and a manual one cannot both write.
func Ensure(root string) (Facts, bool, error) {
	if strings.TrimSpace(root) == "" {
		return Facts{}, false, errors.New("projectwiki: empty project root")
	}
	// The lock lives beside the files it guards, so the place has to exist
	// before it can be taken.
	if err := os.MkdirAll(Dir(root), 0o755); err != nil {
		return Facts{}, false, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), lockTimeout)
	defer cancel()
	release, err := filelock.Acquire(ctx, lockPath(root))
	if err != nil {
		return Facts{}, false, err
	}
	defer release()
	if facts, ok, err := Load(root); err != nil {
		return Facts{}, false, err
	} else if ok {
		return facts, false, nil
	}
	facts, err := Scan(root)
	if err != nil {
		return Facts{}, false, err
	}
	facts.Schema = Schema
	facts.ProjectRoot = root
	facts.GeneratedAt = time.Now()
	if err := saveLocked(root, facts); err != nil {
		return Facts{}, false, err
	}
	return facts, true, nil
}

// UpdateSummary writes a narrative into a wiki that exists: the facts are read
// back under the wiki's lock and written again with the summary replaced and
// everything else as the scan left it, so a model's prose never reshapes the
// structured file. An empty narrative is refused rather than written. Diagrams
// already in the wiki are left untouched.
func UpdateSummary(root, text string) (Facts, error) {
	return updateSummary(root, text, nil, false)
}

// UpdateSummaryWithDiagrams writes a narrative and the diagrams a model drew
// into a wiki that exists. The diagrams travel through the same lock as the
// prose: an explicitly empty set clears them, while UpdateSummary never does.
func UpdateSummaryWithDiagrams(root, text string, diagrams []Diagram) (Facts, error) {
	return updateSummary(root, text, diagrams, true)
}

func updateSummary(root, text string, diagrams []Diagram, withDiagrams bool) (Facts, error) {
	if strings.TrimSpace(root) == "" {
		return Facts{}, errors.New("projectwiki: empty project root")
	}
	if strings.TrimSpace(text) == "" {
		return Facts{}, errors.New("projectwiki: empty narrative")
	}
	// codeql[go/path-injection] read-only project scan under the host-selected root
	if err := os.MkdirAll(Dir(root), 0o755); err != nil {
		return Facts{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), lockTimeout)
	defer cancel()
	release, err := filelock.Acquire(ctx, lockPath(root))
	if err != nil {
		return Facts{}, err
	}
	defer release()
	facts, ok, err := Load(root)
	if err != nil {
		return Facts{}, err
	}
	if !ok {
		return Facts{}, ErrNoWiki
	}
	facts.SetSummary(text)
	if withDiagrams {
		facts.SetDiagrams(diagrams)
	}
	facts.GeneratedAt = time.Now()
	if err := saveLocked(root, facts); err != nil {
		return Facts{}, err
	}
	return facts, nil
}
