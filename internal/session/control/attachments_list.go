package control

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// StoredAttachmentFile is one file in the workspace's paste store, as the
// manager surface lists it: what it is called, where it lives relative to the
// workspace, how large it is, when it was written and whether it is a picture.
type StoredAttachmentFile struct {
	Name  string `json:"name"`
	Path  string `json:"path"`
	Size  int64  `json:"size"`
	Mtime int64  `json:"mtime"`
	Image bool   `json:"image"`
}

// ListAttachmentFiles reads the workspace's paste store without creating it: a
// workspace that never pasted anything answers an empty list rather than an
// error. The same symlink and regular-file rules as the read path apply.
func ListAttachmentFiles(base string) []StoredAttachmentFile {
	if strings.TrimSpace(base) == "" {
		return nil
	}
	root := filepath.Join(base, ".reasonix", "attachments")
	// codeql[go/path-injection] session attachment path under an internally managed store
	info, err := os.Lstat(root)
	if err != nil || info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return nil
	}
	// codeql[go/path-injection] session attachment path under an internally managed store
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil
	}
	out := make([]StoredAttachmentFile, 0, len(entries))
	for _, entry := range entries {
		name := entry.Name()
		if strings.HasPrefix(name, ".") || entry.IsDir() || entry.Type()&os.ModeSymlink != 0 {
			continue
		}
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		rel := attachmentsDir + "/" + name
		out = append(out, StoredAttachmentFile{
			Name: name, Path: rel, Size: info.Size(), Mtime: info.ModTime().Unix(), Image: isImageAttachmentRef(rel),
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Mtime != out[j].Mtime {
			return out[i].Mtime > out[j].Mtime
		}
		return out[i].Name > out[j].Name
	})
	return out
}
