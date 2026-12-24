package serve

import (
	"errors"
	"net/http"
	"path/filepath"
	"strings"

	"reasonix/internal/base/workspacefile"
	"reasonix/internal/base/workspaceid"
	"reasonix/internal/contract/config"
)

// imageTypes are what a document in the workspace may show inline. The type is
// decided by extension here, never sniffed, so a file cannot choose to be HTML.
var imageTypes = map[string]string{
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".gif":  "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".bmp":  "image/bmp",
	".ico":  "image/x-icon",
	".svg":  "image/svg+xml",
}

// workspaceImage serves an image a rendered document references. The response
// is sandboxed: an SVG opened directly at this address is a document on the
// kernel's origin, and must not run the script it may carry.
func (s *Server) workspaceImage(w http.ResponseWriter, r *http.Request) {
	path, err := workspacePath(r.URL.Query().Get("path"))
	if err != nil {
		refuse(w, http.StatusBadRequest, "workspace.path_outside_tree", err.Error(), nil)
		return
	}
	contentType, ok := imageTypes[strings.ToLower(filepath.Ext(path))]
	if !ok {
		refuse(w, http.StatusBadRequest, "workspace.file_unreadable", "not an image this view shows", nil)
		return
	}
	base, ok := s.readRoot(w, r.URL.Query().Get("root"))
	if !ok {
		return
	}
	data, _, err := (workspacefile.Service{Primary: base}).Content(r.Context(), workspacefile.Ref{Path: filepath.ToSlash(path)})
	if err != nil {
		if errors.Is(err, workspacefile.ErrTooLarge) || errors.Is(err, workspacefile.ErrNotFile) {
			refuse(w, http.StatusBadRequest, "workspace.file_unreadable", err.Error(), nil)
		} else {
			refuseOpen(w, err)
		}
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-cache")
	_, _ = w.Write(data)
}

// readRoot is the folder a read comes from: the workspace, or a folder the
// user granted this workspace, named by its own path. A grant lives in the
// user's home, so a checkout cannot add one to itself; a folder not on that
// list, or no longer passing the vetting a grant had to pass, is refused. A
// name is compared by the folder it names, not by its spelling.
func (s *Server) readRoot(w http.ResponseWriter, named string) (string, bool) {
	primary := s.ctl().WorkspaceRoot()
	named = strings.TrimSpace(named)
	if named == "" {
		return primary, true
	}
	// A named root is a folder on this machine, so it is spelled as one: a
	// relative name is not a folder and never names one.
	if filepath.IsAbs(named) && sameFolder(named, primary) {
		return primary, true
	}
	extras, err := s.ctl().ReadableExtraRoots()
	if err != nil {
		refuse(w, http.StatusInternalServerError, "workspace.file_failed", err.Error(), nil)
		return "", false
	}
	for _, extra := range extras {
		if filepath.IsAbs(named) && sameFolder(extra, named) {
			return extra, true
		}
	}
	// Every added project is readable here, not just granted folders: the
	// sidebar shows all trees and files drag between turns. Read-only — the
	// primary workspace stays the only writable root.
	if filepath.IsAbs(named) {
		if projects, err := readWorkspaceList(workspacesPath()); err == nil {
			for _, project := range projects.Paths {
				if sameFolder(project, named) {
					return named, true
				}
			}
		}
	}
	// A granted folder of any remembered project is readable from the
	// sidebar, not only the currently open workspace's own grants. Read-only:
	// file reads report readOnly when base differs from the primary.
	if s.anyProjectGrantedRoot(named) {
		return named, true
	}
	refuse(w, http.StatusForbidden, "workspace.root_not_granted", "that folder is not one this workspace was granted", map[string]any{"root": named})
	return "", false
}

// anyProjectGrantedRoot vets granted folders of every known project with the
// same VetReadableRoot the pane uses, so a hand-written grant of a protected
// folder stays refused even when the sidebar reads another project's tree.
func (s *Server) anyProjectGrantedRoot(named string) bool {
	if !filepath.IsAbs(named) {
		return false
	}
	grants, err := config.NewProjectGrantStore(config.Roots{}.Home()).All()
	if err != nil || len(grants) == 0 {
		return false
	}
	primaries := []string{s.ctl().WorkspaceRoot()}
	if list, err := readWorkspaceList(workspacesPath()); err == nil {
		primaries = append(primaries, list.Paths...)
	}
	for _, primary := range primaries {
		grant, ok := grants[workspaceid.PathFingerprint(primary)]
		if !ok {
			continue
		}
		cfg, err := config.LoadForRootReadOnly(primary)
		if err != nil {
			continue
		}
		for _, extra := range grant.AllowWrite {
			if real, err := cfg.VetReadableRoot(primary, extra); err == nil && sameFolder(real, named) {
				return true
			}
		}
	}
	return false
}
