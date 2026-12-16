package serve

import (
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"reasonix/internal/state/projectwiki"
)

// wikiView is what the sidebar needs to show a project's wiki: whether there
// is one, when it was written, and what it says about the project.
type wikiView struct {
	Root         string                `json:"root"`
	Exists       bool                  `json:"exists"`
	Path         string                `json:"path"`
	GeneratedAt  time.Time             `json:"generatedAt,omitempty"`
	Generator    string                `json:"generator,omitempty"`
	Summary      string                `json:"summary,omitempty"`
	Diagrams     []projectwiki.Diagram `json:"diagrams,omitempty"`
	Languages    []string              `json:"languages,omitempty"`
	TopDirs      []string              `json:"topDirs,omitempty"`
	Dependencies int                   `json:"dependencies"`
	Doc          string                `json:"doc,omitempty"`
}

// wikiViewOf is the one place a facts record becomes what the sidebar reads.
func wikiViewOf(dir string, facts projectwiki.Facts) wikiView {
	return wikiView{
		Root:         dir,
		Exists:       true,
		Path:         filepath.Join(projectwiki.DirName, projectwiki.DocName),
		GeneratedAt:  facts.GeneratedAt,
		Generator:    facts.Generator,
		Summary:      facts.Summary,
		Diagrams:     facts.Diagrams,
		Languages:    facts.Languages,
		TopDirs:      facts.TopDirs,
		Dependencies: len(facts.Dependencies),
	}
}

// workspaceWiki answers what the sidebar asks about a project's wiki. It
// reads only: generating one is the other endpoint's job.
func (h *Hub) workspaceWiki(w http.ResponseWriter, r *http.Request) {
	dir, err := resolveWorkspaceDir(strings.TrimSpace(r.URL.Query().Get("root")))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err)
		return
	}
	facts, ok, err := projectwiki.Load(dir)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err)
		return
	}
	if !ok {
		writeJSON(w, wikiView{Root: dir, Path: filepath.Join(projectwiki.DirName, projectwiki.DocName)})
		return
	}
	view := wikiViewOf(dir, facts)
	view.Doc = projectwiki.Render(facts)
	writeJSON(w, view)
}

// generateWorkspaceWiki writes a project's wiki. The scan reads files and
// nothing else: no manifest is executed and no build is run, so generating a
// wiki cannot make the project do anything.
func (h *Hub) generateWorkspaceWiki(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Root string `json:"root"`
		Path string `json:"path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		badBody(w)
		return
	}
	requested := strings.TrimSpace(body.Root)
	if requested == "" {
		requested = strings.TrimSpace(body.Path)
	}
	dir, err := resolveWorkspaceDir(requested)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err)
		return
	}
	facts, err := projectwiki.Scan(dir)
	if err != nil {
		saveFailed(w, http.StatusBadRequest, "wiki.scan_failed", err)
		return
	}
	if err := projectwiki.Save(dir, facts); err != nil {
		saveFailed(w, http.StatusInternalServerError, "wiki.scan_failed", err)
		return
	}
	writeJSON(w, wikiViewOf(dir, facts))
}

// saveWorkspaceWikiSummary puts a narrative into a wiki that already exists and
// changes nothing else: the facts are read back and written again as the scan
// left them, so prose can never reshape the structured file.
func (h *Hub) saveWorkspaceWikiSummary(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Root     string                 `json:"root"`
		Summary  string                 `json:"summary"`
		Diagrams *[]projectwiki.Diagram `json:"diagrams,omitempty"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&body); err != nil {
		badBody(w)
		return
	}
	dir, err := resolveWorkspaceDir(strings.TrimSpace(body.Root))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err)
		return
	}
	if _, ok, err := projectwiki.Load(dir); err != nil {
		writeErr(w, http.StatusInternalServerError, err)
		return
	} else if !ok {
		// A narrative with no scan under it says nothing about the project, so
		// the scan has to have run first. The refusal writes nothing.
		saveFailed(w, http.StatusConflict, "wiki.scan_failed", errors.New("the project wiki has not been generated yet"))
		return
	}
	if strings.TrimSpace(body.Summary) == "" {
		// An empty narrative would drop the words already there, which is not
		// what a call that only ever adds prose came to do.
		missingField(w, "summary")
		return
	}
	var facts projectwiki.Facts
	// Only a supplied field speaks for the diagrams; an older caller that
	// sends prose alone must not wipe what a previous run drew. Both writers
	// take the wiki lock, so prose and pictures land together.
	if body.Diagrams != nil {
		facts, err = projectwiki.UpdateSummaryWithDiagrams(dir, body.Summary, *body.Diagrams)
	} else {
		facts, err = projectwiki.UpdateSummary(dir, body.Summary)
	}
	if err != nil {
		saveFailed(w, http.StatusInternalServerError, "wiki.scan_failed", err)
		return
	}
	writeJSON(w, wikiViewOf(dir, facts))
}
