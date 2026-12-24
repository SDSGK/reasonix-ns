package serve

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"reasonix/internal/contract/config"
)

// extraRootVet resolves and checks a folder before it can be granted.
type extraRootVet func(primary, dir string, existing []string) (string, error)

// editProjectExtraRoots reconciles the folders granted to a remembered project
// without needing an open pane. The pane-scoped /workspace/roots route requires
// a live runtime and a current model to rebuild, so it cannot edit a project
// that is only listed in the sidebar.
func (h *Hub) editProjectExtraRoots(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Root   string   `json:"root"`
		Add    []string `json:"add"`
		Remove []string `json:"remove"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body); err != nil {
		badBody(w)
		return
	}
	root := strings.TrimSpace(body.Root)
	if root == "" || !filepath.IsAbs(root) {
		refuse(w, http.StatusBadRequest, "workspace_roots.path_required", "project root is required", nil)
		return
	}
	root = filepath.Clean(root)
	if st, err := os.Stat(root); err != nil || !st.IsDir() {
		refuse(w, http.StatusBadRequest, "workspace_roots.not_directory", "project folder does not exist", nil)
		return
	}
	cfg, err := config.LoadForRootReadOnly(root)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err)
		return
	}
	if err := reconcileProjectExtraRoots(root, body.Add, body.Remove, cfg.VetExtraRoot); err != nil {
		var refusal *config.WorkspaceRootError
		switch {
		case errors.As(err, &refusal):
			refuse(w, http.StatusBadRequest, string(refusal.Code), "this folder cannot be added", nil)
		case errors.Is(err, config.ErrProjectGrantsUnavailable):
			refuse(w, http.StatusConflict, "project_grants.unavailable", "workspace folders could not be updated", nil)
		default:
			writeErr(w, http.StatusInternalServerError, err)
		}
		return
	}
	grant, err := config.NewProjectGrantStore(config.Roots{}.Home()).Grant(root)
	if err != nil {
		refuse(w, http.StatusConflict, "project_grants.unavailable", "workspace folders could not be read", nil)
		return
	}
	writeJSON(w, struct {
		ExtraRoots []string `json:"extraRoots"`
	}{ExtraRoots: grant.AllowWrite})
}

func reconcileProjectExtraRoots(root string, add, remove []string, vet extraRootVet) error {
	store := config.NewProjectGrantStore(config.Roots{}.Home())
	return store.Update(root, func(g config.ProjectGrant) (config.ProjectGrant, error) {
		for _, dir := range remove {
			target := filepath.Clean(strings.TrimSpace(dir))
			if target == "" || !filepath.IsAbs(target) {
				continue
			}
			g.AllowWrite = slices.DeleteFunc(g.AllowWrite, func(saved string) bool { return sameFolder(saved, target) })
		}
		for _, dir := range add {
			resolved, err := vet(root, dir, g.AllowWrite)
			if err != nil {
				return g, err
			}
			if !slices.ContainsFunc(g.AllowWrite, func(saved string) bool { return sameFolder(saved, resolved) }) {
				g.AllowWrite = append(g.AllowWrite, resolved)
			}
		}
		return g, nil
	})
}
