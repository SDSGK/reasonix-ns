package control

import (
	"os"
	"path/filepath"
	"strings"
)

// DeleteAttachmentFile removes one file from the workspace's paste store. Only
// a plain regular file sitting directly in .reasonix/attachments can go: names
// with separators, dot files, symlinks and directories are refused so the
// manager can never step outside the store.
func DeleteAttachmentFile(base, name string) error {
	if strings.TrimSpace(base) == "" {
		return os.ErrNotExist
	}
	if !isAttachmentIndexName(name) {
		return os.ErrInvalid
	}
	root := filepath.Join(base, ".reasonix", "attachments")
	// codeql[go/path-injection] session attachment path under an internally managed store
	info, err := os.Lstat(root)
	if err != nil || info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return os.ErrNotExist
	}
	target := filepath.Join(root, name)
	// codeql[go/path-injection] session attachment path under an internally managed store
	file, err := os.Lstat(target)
	if err != nil {
		return err
	}
	if file.Mode()&os.ModeSymlink != 0 || !file.Mode().IsRegular() {
		return os.ErrInvalid
	}
	return os.Remove(target)
}
