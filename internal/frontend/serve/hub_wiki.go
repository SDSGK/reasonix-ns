package serve

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"reasonix/internal/state/projectwiki"
)

// wikiView is what the sidebar needs to show a project's wiki: whether there
// is one, when it was written, and what it says about the project.
type wikiView struct {
	Root         string    `json:"root"`
	Exists       bool      `json:"exists"`
	Path         string    `json:"path"`
	GeneratedAt  time.Time `json:"generatedAt,omitempty"`
	Generator    string    `json:"generator,omitempty"`
	Summary      string    `json:"summary,omitempty"`
	Languages    []string  `json:"languages,omitempty"`
	TopDirs      []string  `json:"topDirs,omitempty"`
	Dependencies int       `json:"dependencies"`
	Doc          string    `json:"doc,omitempty"`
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
	writeJSON(w, wikiView{
		Root:         dir,
		Exists:       true,
		Path:         filepath.Join(projectwiki.DirName, projectwiki.DocName),
		GeneratedAt:  facts.GeneratedAt,
		Generator:    facts.Generator,
		Summary:      facts.Summary,
		Languages:    facts.Languages,
		TopDirs:      facts.TopDirs,
		Dependencies: len(facts.Dependencies),
		Doc:          projectwiki.Render(facts),
	})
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
	writeJSON(w, wikiView{
		Root:         dir,
		Exists:       true,
		Path:         filepath.Join(projectwiki.DirName, projectwiki.DocName),
		GeneratedAt:  facts.GeneratedAt,
		Generator:    facts.Generator,
		Summary:      facts.Summary,
		Languages:    facts.Languages,
		TopDirs:      facts.TopDirs,
		Dependencies: len(facts.Dependencies),
	})
}
