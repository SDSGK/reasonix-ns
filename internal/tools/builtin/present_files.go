package builtin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"reasonix/internal/base/workspacefile"
	"reasonix/internal/contract/delivery"
	"reasonix/internal/contract/tool"
)

func init() { tool.RegisterConditional(presentFiles{}) }

// PresentFiles binds the declaration tool to the same file policy as reads.
func (w Workspace) PresentFiles() tool.Tool {
	readRoots := realRoots(w.ReadRoots)
	if len(w.ReadRoots) > 0 && len(readRoots) == 0 {
		readRoots = []string{filepath.Join(string(filepath.Separator), "\x00unresolved")}
	}
	return presentFiles{workDir: w.Dir, roots: w.WriteRoots, readRoots: readRoots, forbidRoots: realRoots(w.ForbidReadRoots)}
}

type presentFiles struct {
	workDir     string
	roots       []string
	readRoots   []string
	forbidRoots []string
}

func (presentFiles) Name() string { return delivery.ToolName }

// The first sentence is the lead the deferred index shows the model, and that
// index is part of the provider's cached prefix, so it stays as it is.
func (presentFiles) Description() string {
	return "Present existing final files as clickable cards, including shell-created documents. " +
		"Paths are relative to the workspace root, so a file in a subdirectory needs its full path from that root, e.g. src/components/App.vue. " +
		"A file in an authorized folder is named by its absolute path. " +
		"Opens current files, not snapshots; does not certify correctness."
}

func (presentFiles) Schema() json.RawMessage {
	return json.RawMessage(`{"type":"object","properties":{"files":{"type":"array","minItems":1,"maxItems":4,"description":"The files to show, one to four of them.","items":{"type":"object","properties":{"path":{"type":"string","maxLength":4096,"description":"Path relative to the workspace root, e.g. src/components/App.vue; a file in an authorized folder is named by its absolute path"},"description":{"type":"string","maxLength":256,"description":"What the file is, shown on the card."}},"required":["path"],"additionalProperties":false}}},"required":["files"],"additionalProperties":false}`)
}
func (presentFiles) ReadOnly() bool    { return true }
func (presentFiles) FilePresentation() {}
func (presentFiles) SnipHint() tool.SnipHint {
	return tool.SnipHint{Head: 1, Tail: 1, HeadChars: 32 << 10, TailChars: 1}
}

func (p presentFiles) ReadPaths(_ context.Context, args json.RawMessage) ([]string, error) {
	var in struct {
		Files []struct {
			Path string `json:"path"`
		} `json:"files"`
	}
	if err := json.Unmarshal(args, &in); err != nil {
		return nil, err
	}
	var paths []string
	for _, file := range in.Files {
		path := file.Path
		if !filepath.IsAbs(path) {
			path = filepath.Join(p.workDir, path)
		}
		paths = append(paths, path)
	}
	return paths, nil
}

// ErrDeliveryAmbiguous marks a delivery path that names several files, so the
// model is told which ones instead of that the path is wrong.
var ErrDeliveryAmbiguous = errors.New("path names several files")

// ambiguousDeliveryError carries the files a delivery path could have meant.
type ambiguousDeliveryError struct {
	Path       string
	Candidates []string
	Count      int
}

func (e *ambiguousDeliveryError) Error() string {
	return fmt.Sprintf("%s: %q matches %d files; pass the full path relative to the workspace root: %s",
		ErrDeliveryAmbiguous, e.Path, e.Count, strings.Join(e.Candidates, ", "))
}

func (e *ambiguousDeliveryError) Unwrap() error { return ErrDeliveryAmbiguous }

// deliveryCandidateLimit bounds how many candidates one unresolved delivery names.
const deliveryCandidateLimit = 5

// deliverySearchLimit bounds how much of the tree one unresolved delivery walks.
const deliverySearchLimit = 50000

// deliveryPathHint tells the model which directory a relative path is read
// from, so a path it wrote relative to a subdirectory can be corrected.
const deliveryPathHint = "paths are relative to the workspace root; a file in a subdirectory needs its full path from that root, and a file in an authorized folder needs its absolute path"

func (p presentFiles) Execute(ctx context.Context, args json.RawMessage) (string, error) {
	var in struct {
		Files []struct {
			Path        string `json:"path"`
			Description string `json:"description"`
		} `json:"files"`
	}
	if err := json.Unmarshal(args, &in); err != nil {
		return "", err
	}
	if len(in.Files) == 0 || len(in.Files) > delivery.MaxFiles {
		return "", fmt.Errorf("present_files requires 1 to 4 files")
	}
	root, err := filepath.Abs(p.workDir)
	if err != nil {
		return "", err
	}
	service := workspacefile.Service{Primary: root, Extra: p.roots}
	result := delivery.Result{Version: 1, Files: make([]delivery.File, 0, len(in.Files))}
	for _, file := range in.Files {
		if len(file.Path) > 4096 || len(file.Description) > 1024 {
			return "", fmt.Errorf("file path or description is too long")
		}
		ref, err := service.Resolve(file.Path)
		if err != nil {
			return "", err
		}
		ref, err = p.resolveDelivery(ctx, root, ref, filepath.IsAbs(file.Path))
		if err != nil {
			return "", err
		}
		base := deliveryBase(root, ref)
		target, err := filepath.EvalSymlinks(filepath.Join(base, filepath.FromSlash(ref.Path)))
		if err != nil {
			return "", err
		}
		if err := checkReadTargetAccess(p.readRoots, p.forbidRoots, target); err != nil {
			return "", err
		}
		if _, err := service.Info(ctx, ref); err != nil {
			return "", err
		}
		result.Files = append(result.Files, delivery.File{Path: ref.Path, Root: ref.Root, Description: file.Description})
	}
	data, err := json.Marshal(result)
	if len(data) > 32<<10 {
		return "", fmt.Errorf("file declaration exceeds 32 KiB")
	}
	return string(data), err
}

// resolveDelivery finds the file a delivery names. The path as given wins; a
// relative path that names one file under the workspace root is that file, so
// a path written relative to a subdirectory still opens; a name that matches
// several files names them, so the model picks one.
func (p presentFiles) resolveDelivery(ctx context.Context, root string, ref workspacefile.Ref, absolute bool) (workspacefile.Ref, error) {
	base := deliveryBase(root, ref)
	target := filepath.Join(base, filepath.FromSlash(ref.Path))
	info, err := os.Stat(target)
	switch {
	case err == nil && info.Mode().IsRegular():
		return ref, nil
	case err == nil:
		return workspacefile.Ref{}, fmt.Errorf("%w: %s", workspacefile.ErrNotFile, ref.Path)
	case !errors.Is(err, fs.ErrNotExist):
		return workspacefile.Ref{}, err
	}
	if _, err := os.Lstat(target); err == nil {
		return workspacefile.Ref{}, fmt.Errorf("%w: %s", workspacefile.ErrMissing, ref.Path)
	}
	if absolute {
		// An absolute path names one place; a name that matches elsewhere would
		// be a different file, so the missing file is the whole answer.
		return workspacefile.Ref{}, fmt.Errorf("%w: %s", workspacefile.ErrMissing, ref.Path)
	}
	matches, count := p.matchByName(ctx, base, ref.Path)
	switch count {
	case 0:
		return workspacefile.Ref{}, fmt.Errorf("%w: %s (%s)", workspacefile.ErrMissing, ref.Path, deliveryPathHint)
	case 1:
		return workspacefile.Ref{Path: matches[0]}, nil
	default:
		return workspacefile.Ref{}, &ambiguousDeliveryError{Path: ref.Path, Candidates: matches, Count: count}
	}
}

// deliveryBase is the directory a delivery path is read from: the authorized
// folder it names, or the workspace root.
func deliveryBase(root string, ref workspacefile.Ref) string {
	if ref.Root != "" {
		return ref.Root
	}
	return root
}

// matchByName lists the files under root that the given path could have meant.
// A path written relative to a subdirectory names the files whose path ends
// with it; when none does, the bare name names every file called that.
func (p presentFiles) matchByName(ctx context.Context, root, path string) ([]string, int) {
	tail := strings.Trim(filepath.ToSlash(path), "/")
	if tail == "" {
		return nil, 0
	}
	name := filepath.Base(filepath.FromSlash(tail))
	var byTail, byName []string
	tailCount, nameCount := 0, 0
	seen := 0
	confine := newWalkConfine(p.forbidRoots, p.readRoots, root)
	_ = filepath.WalkDir(root, func(found string, d fs.DirEntry, err error) error {
		if ctx.Err() != nil {
			return filepath.SkipAll
		}
		if err != nil {
			return nil
		}
		seen++
		if seen > deliverySearchLimit {
			return filepath.SkipAll
		}
		if d.IsDir() {
			if skipWalkDir(root, found, d.Name()) || confine.blocked(found, d) {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() || confine.blocked(found, d) {
			return nil
		}
		rel, rerr := filepath.Rel(root, found)
		if rerr != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		if rel == tail || strings.HasSuffix(rel, "/"+tail) {
			tailCount++
			if len(byTail) < deliveryCandidateLimit {
				byTail = append(byTail, rel)
			}
		}
		if filepath.Base(rel) == name {
			nameCount++
			if len(byName) < deliveryCandidateLimit {
				byName = append(byName, rel)
			}
		}
		return nil
	})
	slices.Sort(byTail)
	slices.Sort(byName)
	if tailCount > 0 {
		return byTail, tailCount
	}
	return byName, nameCount
}
