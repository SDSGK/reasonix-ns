package serve

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"reasonix/internal/base/workspaceid"
	"reasonix/internal/contract/config"
)

// extraRootVet resolves and checks a folder before it can be granted.
type extraRootVet func(primary, dir string, existing []string) (string, error)

// cleanProjectDir resolves a project folder from a request body, refusing
// anything that is not an existing absolute directory.
func cleanProjectDir(w http.ResponseWriter, value string) (string, bool) {
	dir := strings.TrimSpace(value)
	if dir == "" || !filepath.IsAbs(dir) {
		refuse(w, http.StatusBadRequest, "workspace_roots.path_required", "project root is required", nil)
		return "", false
	}
	dir = filepath.Clean(dir)
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		refuse(w, http.StatusBadRequest, "workspace_roots.not_directory", "project folder does not exist", nil)
		return "", false
	}
	return dir, true
}

// swapRefusal answers a vetting or grant failure with the code the kernel
// reported, so the window can say why the folder was refused.
func swapRefusal(w http.ResponseWriter, err error) {
	var refusal *config.WorkspaceRootError
	switch {
	case errors.As(err, &refusal):
		refuse(w, http.StatusBadRequest, string(refusal.Code), "this folder cannot be used as a workspace root", nil)
	case errors.Is(err, config.ErrProjectGrantsUnavailable):
		refuse(w, http.StatusConflict, "project_grants.unavailable", "workspace folders could not be updated", nil)
	default:
		writeErr(w, http.StatusInternalServerError, err)
	}
}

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
	root, ok := cleanProjectDir(w, body.Root)
	if !ok {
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

// editProjectPrimarySwap promotes an auxiliary folder to the project's primary
// root and demotes the old primary to an auxiliary folder. The sidebar and
// galaxy both derive (主)/(辅) from /tree, so changing the remembered root and
// the project grants is what refreshes every label after the window reloads.
func (h *Hub) editProjectPrimarySwap(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Root   string `json:"root"`
		Target string `json:"target"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body); err != nil {
		badBody(w)
		return
	}
	root, ok := cleanProjectDir(w, body.Root)
	if !ok {
		return
	}
	named, ok := cleanProjectDir(w, body.Target)
	if !ok {
		return
	}
	if sameFolder(root, named) {
		refuse(w, http.StatusBadRequest, string(config.RootCoveredAlready), "the folder is already the primary", nil)
		return
	}
	cfgRoot, err := config.LoadForRootReadOnly(root)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err)
		return
	}
	cfgTarget, err := config.LoadForRootReadOnly(named)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err)
		return
	}
	grant, err := config.NewProjectGrantStore(config.Roots{}.Home()).Grant(root)
	if err != nil {
		swapRefusal(w, err)
		return
	}
	// Only a folder already granted to this project may become its primary.
	target := ""
	for _, dir := range grant.AllowWrite {
		if sameFolder(dir, named) {
			target = filepath.Clean(dir)
			break
		}
	}
	if target == "" {
		refuse(w, http.StatusBadRequest, "workspace.root_not_granted", "the folder is not an auxiliary folder of this project", nil)
		return
	}
	if _, err := cfgRoot.VetReadableRoot(root, target); err != nil {
		swapRefusal(w, err)
		return
	}
	if _, err := cfgTarget.VetReadableRoot(target, root); err != nil {
		swapRefusal(w, err)
		return
	}
	if !rememberedRoot(root) {
		refuse(w, http.StatusNotFound, "workspace.not_listed", "this project is not in the sidebar", nil)
		return
	}
	if err := reconcileSwapPrimary(root, target, cfgTarget.VetExtraRoot, cfgTarget.VetReadableRoot); err != nil {
		swapRefusal(w, err)
		return
	}
	if err := replaceRememberedRoot(root, target); err != nil {
		// Best-effort rollback of the grants so the sidebar never points at a
		// primary whose grants still belong to the old folder.
		_ = reconcileSwapPrimary(target, root, cfgRoot.VetExtraRoot, cfgRoot.VetReadableRoot)
		writeErr(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, struct {
		Root       string   `json:"root"`
		ExtraRoots []string `json:"extraRoots"`
	}{Root: target, ExtraRoots: projectExtraRoots([]string{target})})
}

func rememberedRoot(root string) bool {
	list, err := readWorkspaceList(workspacesPath())
	if err != nil {
		return false
	}
	return slices.ContainsFunc(list.Paths, func(dir string) bool { return sameFolder(dir, root) })
}

func replaceRememberedRoot(root, target string) error {
	return updateWorkspaceList(context.Background(), false, func(list *workspaceList) error {
		found := false
		paths := make([]string, 0, len(list.Paths))
		for _, dir := range list.Paths {
			if sameFolder(dir, root) {
				found = true
				paths = append(paths, target)
			} else if !sameFolder(dir, target) {
				paths = append(paths, dir)
			}
		}
		if !found {
			return errWorkspaceNotRemembered
		}
		list.Paths = paths
		if sameFolder(list.Launch, root) || sameFolder(list.Launch, target) {
			list.Launch = target
		}
		return nil
	})
}

// reconcileSwapPrimary moves every auxiliary grant from the old primary to the
// new one, keeps the old primary as an auxiliary folder, and preserves the
// project's remembered rules and trust. Both sides are written under one lock.
func reconcileSwapPrimary(root, target string, vetExtra extraRootVet, vetReadable func(primary, dir string) (string, error)) error {
	store := config.NewProjectGrantStore(config.Roots{}.Home())
	oldKey := workspaceid.PathFingerprint(root)
	newKey := workspaceid.PathFingerprint(target)
	return store.UpdateMany([]string{root, target}, func(grants map[string]config.ProjectGrant) error {
		oldGrant := grants[oldKey]
		newGrant := grants[newKey]
		var carried []string
		for _, dir := range oldGrant.AllowWrite {
			real, err := vetReadable(target, dir)
			if err != nil {
				return err
			}
			if sameFolder(real, root) || sameFolder(real, target) {
				continue
			}
			if !slices.ContainsFunc(carried, func(saved string) bool { return sameFolder(saved, real) }) {
				carried = append(carried, real)
			}
		}
		demoted, err := vetExtra(target, root, carried)
		if err != nil {
			return err
		}
		extras := append([]string{demoted}, carried...)
		for _, dir := range newGrant.AllowWrite {
			real, err := vetReadable(target, dir)
			if err != nil {
				return err
			}
			if !sameFolder(real, target) && !slices.ContainsFunc(extras, func(saved string) bool { return sameFolder(saved, real) }) {
				extras = append(extras, real)
			}
		}
		for _, rule := range oldGrant.Allow {
			if !slices.Contains(newGrant.Allow, rule) {
				newGrant.Allow = append(newGrant.Allow, rule)
			}
		}
		if oldGrant.Trust == config.WorkspaceTrusted {
			newGrant.Trust = config.WorkspaceTrusted
		}
		newGrant.AllowWrite = extras
		oldGrant.AllowWrite = nil
		grants[newKey] = newGrant
		grants[oldKey] = oldGrant
		return nil
	})
}
