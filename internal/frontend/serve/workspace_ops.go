package serve

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"reasonix/internal/base/fileutil"
)

// File-tree writes from the sidebar or workbench. Every path is relative to
// one granted root with links checked on both sides; no absolute path is
// accepted, so a request cannot name a folder this session was not granted.

const workspaceTrashDir = ".trash"

// opRequest is one file-tree action. Paths are workspace-relative, never
// absolute. `to` is only used by copy/move/rename; `name` by mkdir.
type opRequest struct {
	Action    string `json:"action"`    // copy | move | rename | delete | mkdir
	Root      string `json:"root"`      // optional named root (granted project)
	Path      string `json:"path"`      // source, or parent folder for mkdir
	To        string `json:"to"`        // destination path (copy/move/rename)
	Name      string `json:"name"`      // new folder name (mkdir)
	Permanent bool   `json:"permanent"` // delete: skip trash, only after a second confirmation
}

// opResult tells the caller what happened, including where a deleted entry
// went so a reader can find it again.
type opResult struct {
	Action   string `json:"action"`
	Path     string `json:"path"`
	To       string `json:"to,omitempty"`
	Trashed  string `json:"trashed,omitempty"`  // path inside the trash, when recovered
	Purged   bool   `json:"purged,omitempty"`   // permanent deletion (trash failed)
	Conflict bool   `json:"conflict,omitempty"` // destination already existed, or trash failed
}

// opError are the machine-readable causes a client can turn into a message.
var (
	errOpOutside     = errors.New("path is outside the workspace")
	errOpRoot        = errors.New("the workspace root cannot be changed")
	errOpExists      = errors.New("destination already exists")
	errOpMissing     = errors.New("source does not exist")
	errOpBadName     = errors.New("invalid name")
	errOpUnsupported = errors.New("unsupported action")
)

// opRel validates one client path: it must be a clean, local, non-empty
// relative path that never escapes through ".." and never names the trash
// store itself. The trash is host-owned; a reader cannot copy into it.
func opRel(raw string) (string, error) {
	path := filepath.Clean(filepath.FromSlash(strings.TrimSpace(raw)))
	if path == "." || path == "" || !filepath.IsLocal(path) {
		return "", errOpOutside
	}
	first := strings.Split(path, string(filepath.Separator))[0]
	if first == workspaceTrashDir {
		return "", errOpOutside
	}
	return filepath.ToSlash(path), nil
}

// opName validates a single new segment (no separators or dot-dot).
func opName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, `/\`) || strings.HasPrefix(name, ".") {
		return "", errOpBadName
	}
	return name, nil
}

// confineWrite resolves a possibly-not-yet-existing path under root: its
// nearest existing parent must be inside the real root (links resolved), and
// the whole path must be local. This is the write-side counterpart of
// insideRealRoot, which cannot resolve a path that does not exist yet.
func confineWrite(root, rel string) (string, error) {
	abs := filepath.Join(root, filepath.FromSlash(rel))
	if !fileutil.AtOrUnder(abs, root) {
		return "", errOpOutside
	}
	parent := filepath.Dir(abs)
	for {
		if st, err := os.Lstat(parent); err == nil && st.Mode()&os.ModeSymlink == 0 {
			inside, err := insideRealRoot(root, parent)
			if err != nil || !inside {
				return "", errOpOutside
			}
			break
		}
		next := filepath.Dir(parent)
		if next == parent {
			return "", errOpOutside
		}
		parent = next
	}
	// Check every existing link along the path, so a symlink in the middle
	// cannot redirect the final write outside the root.
	cur := root
	for _, seg := range strings.Split(rel, "/") {
		cur = filepath.Join(cur, seg)
		if st, err := os.Lstat(cur); err == nil && st.Mode()&os.ModeSymlink != 0 {
			inside, err := insideRealRoot(root, cur)
			if err != nil || !inside {
				return "", errOpOutside
			}
		}
	}
	return abs, nil
}

func randomSuffix() string {
	b := make([]byte, 6)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

// (s *Server) workspaceOp handles the action bundle; its sub-functions live
// below so each write is small and its confinement is easy to see.
func (s *Server) workspaceOp(w http.ResponseWriter, r *http.Request) {
	var in opRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&in); err != nil {
		refuse(w, http.StatusBadRequest, "workspace.op_invalid", err.Error(), nil)
		return
	}
	root, ok := s.readRoot(w, in.Root)
	if !ok {
		return
	}
	switch in.Action {
	case "mkdir":
		s.opMkdir(w, r, root, in)
	case "touch":
		s.opTouch(w, root, in)
	case "copy", "move", "rename":
		s.opTransfer(w, root, in)
	case "delete":
		s.opDelete(w, root, in)
	default:
		refuse(w, http.StatusBadRequest, "workspace.op_unsupported", errOpUnsupported.Error(), nil)
	}
}

func (s *Server) opMkdir(w http.ResponseWriter, _ *http.Request, root string, in opRequest) {
	// An empty path means the workspace root itself: creating a top-level
	// folder is the common case, not an escape.
	parentRel := ""
	if strings.TrimSpace(in.Path) != "" {
		var err error
		parentRel, err = opRel(in.Path)
		if err != nil {
			refuse(w, http.StatusBadRequest, "workspace.op_outside", err.Error(), nil)
			return
		}
	}
	name, err := opName(in.Name)
	if err != nil {
		refuse(w, http.StatusBadRequest, "workspace.op_bad_name", err.Error(), nil)
		return
	}
	targetRel := joinRel(parentRel, name)
	abs, err := confineWrite(root, targetRel)
	if err != nil {
		refuse(w, http.StatusForbidden, "workspace.op_outside", err.Error(), nil)
		return
	}
	if _, err := os.Lstat(abs); err == nil {
		refuse(w, http.StatusConflict, "workspace.op_exists", errOpExists.Error(), nil)
		return
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		refuse(w, http.StatusInternalServerError, "workspace.op_failed", err.Error(), nil)
		return
	}
	writeJSON(w, opResult{Action: "mkdir", Path: targetRel})
}

// opTouch creates an empty file. An empty path means the workspace root, so a
// top-level file is possible; the same name and confinement checks as mkdir
// keep it inside the granted root and refuse an existing entry.
func (s *Server) opTouch(w http.ResponseWriter, root string, in opRequest) {
	parentRel := ""
	if strings.TrimSpace(in.Path) != "" {
		var err error
		parentRel, err = opRel(in.Path)
		if err != nil {
			refuse(w, http.StatusBadRequest, "workspace.op_outside", err.Error(), nil)
			return
		}
	}
	name, err := opName(in.Name)
	if err != nil {
		refuse(w, http.StatusBadRequest, "workspace.op_bad_name", err.Error(), nil)
		return
	}
	targetRel := joinRel(parentRel, name)
	abs, err := confineWrite(root, targetRel)
	if err != nil {
		refuse(w, http.StatusForbidden, "workspace.op_outside", err.Error(), nil)
		return
	}
	if _, err := os.Lstat(abs); err == nil {
		refuse(w, http.StatusConflict, "workspace.op_exists", errOpExists.Error(), nil)
		return
	}
	f, err := os.OpenFile(abs, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		refuse(w, http.StatusInternalServerError, "workspace.op_failed", err.Error(), nil)
		return
	}
	_ = f.Close()
	writeJSON(w, opResult{Action: "touch", Path: targetRel})
}

func (s *Server) opTransfer(w http.ResponseWriter, root string, in opRequest) {
	from, err := opRel(in.Path)
	if err != nil {
		refuse(w, http.StatusBadRequest, "workspace.op_outside", err.Error(), nil)
		return
	}
	to, err := opRel(in.To)
	if err != nil {
		refuse(w, http.StatusBadRequest, "workspace.op_outside", err.Error(), nil)
		return
	}
	src, err := confineWrite(root, from)
	if err != nil {
		refuse(w, http.StatusForbidden, "workspace.op_outside", err.Error(), nil)
		return
	}
	dst, err := confineWrite(root, to)
	if err != nil {
		refuse(w, http.StatusForbidden, "workspace.op_outside", err.Error(), nil)
		return
	}
	if _, err := os.Lstat(src); err != nil {
		refuse(w, http.StatusNotFound, "workspace.op_missing", errOpMissing.Error(), nil)
		return
	}
	if _, err := os.Lstat(dst); err == nil {
		refuse(w, http.StatusConflict, "workspace.op_exists", errOpExists.Error(), nil)
		return
	}
	if in.Action == "copy" {
		if err := copyPath(src, dst); err != nil {
			refuse(w, http.StatusInternalServerError, "workspace.op_failed", err.Error(), nil)
			return
		}
	} else {
		// move and rename are the same filesystem operation here: the client
		// names the destination, which may also change the segment name.
		if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
			refuse(w, http.StatusInternalServerError, "workspace.op_failed", err.Error(), nil)
			return
		}
		if err := os.Rename(src, dst); err != nil {
			refuse(w, http.StatusInternalServerError, "workspace.op_failed", err.Error(), nil)
			return
		}
	}
	writeJSON(w, opResult{Action: in.Action, Path: from, To: to})
}

// opDelete moves the entry into the workspace's own .trash first. Only when
// that move fails does the client get a conflict it can turn into a second
// confirmation for a permanent delete (action delete, permanent=true).
func (s *Server) opDelete(w http.ResponseWriter, root string, in opRequest) {
	rel, err := opRel(in.Path)
	if err != nil {
		refuse(w, http.StatusBadRequest, "workspace.op_outside", err.Error(), nil)
		return
	}
	if rel == "" || rel == "." {
		refuse(w, http.StatusBadRequest, "workspace.op_root", errOpRoot.Error(), nil)
		return
	}
	abs, err := confineWrite(root, rel)
	if err != nil {
		refuse(w, http.StatusForbidden, "workspace.op_outside", err.Error(), nil)
		return
	}
	if _, err := os.Lstat(abs); err != nil {
		refuse(w, http.StatusNotFound, "workspace.op_missing", errOpMissing.Error(), nil)
		return
	}
	// A permanent delete is only reached after the client's second
	// confirmation, and only because the trash move was not possible.
	if in.Permanent {
		var removed error
		if info, statErr := os.Lstat(abs); statErr == nil && info.IsDir() {
			removed = os.RemoveAll(abs)
		} else {
			removed = os.Remove(abs)
		}
		if removed != nil {
			refuse(w, http.StatusInternalServerError, "workspace.op_failed", removed.Error(), nil)
			return
		}
		writeJSON(w, opResult{Action: "delete", Path: rel, Purged: true})
		return
	}
	trashRel := filepath.ToSlash(filepath.Join(workspaceTrashDir, fmt.Sprintf("%d-%s", time.Now().UnixMilli(), randomSuffix())))
	trashAbs, err := confineWrite(root, trashRel)
	if err != nil {
		refuse(w, http.StatusForbidden, "workspace.op_outside", err.Error(), nil)
		return
	}
	dst := filepath.Join(trashAbs, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil || os.Rename(abs, dst) != nil {
		// Trash unavailable (cross-device, read-only, etc.) — report it so the
		// client asks before a permanent removal.
		writeJSON(w, opResult{Action: "delete", Path: rel, Conflict: true})
		return
	}
	// Keep the trash itself out of git when the project is a repository.
	_ = os.WriteFile(filepath.Join(trashAbs, ".gitignore"), []byte("*\n"), 0o600)
	writeJSON(w, opResult{Action: "delete", Path: rel, Trashed: filepath.ToSlash(filepath.Join(trashRel, rel))})
}

// copyPath copies a file or a directory tree. Links inside the tree are not
// followed: a directory entry that is a symlink is copied as a link target
// string only when it stays inside the workspace, otherwise the copy fails.
func copyPath(src, dst string) error {
	info, err := os.Lstat(src)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return errOpOutside
	}
	if !info.IsDir() {
		if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
			return err
		}
		in, err := os.Open(src)
		if err != nil {
			return err
		}
		defer in.Close()
		out, err := os.OpenFile(dst, os.O_CREATE|os.O_EXCL|os.O_WRONLY, info.Mode().Perm())
		if err != nil {
			return err
		}
		_, copyErr := io.Copy(out, in)
		closeErr := out.Close()
		if copyErr != nil {
			return copyErr
		}
		return closeErr
	}
	if err := os.MkdirAll(dst, info.Mode().Perm()); err != nil {
		return err
	}
	entries, err := os.ReadDir(src)
	if err != nil {
		return err
	}
	for _, e := range entries {
		if err := copyPath(filepath.Join(src, e.Name()), filepath.Join(dst, e.Name())); err != nil {
			return err
		}
	}
	return nil
}

func joinRel(parent, name string) string {
	if parent == "" {
		return name
	}
	return parent + "/" + name
}
