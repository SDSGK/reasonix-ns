package control

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"reasonix/internal/base/fileutil"
)

// attachmentSeqLen is the six digits every day's counter is written with.
const attachmentSeqLen = 6

// nextAttachmentSeq is one past the highest number already used for this local
// day, so a day starts at 000001 and a new day starts over.
func nextAttachmentSeq(directory *os.Root, day string) int {
	dir, err := directory.Open(".")
	if err != nil {
		return 1
	}
	defer dir.Close()
	entries, err := dir.ReadDir(-1)
	if err != nil {
		return 1
	}
	prefix := day + "-"
	high := 0
	for _, entry := range entries {
		name := entry.Name()
		if !strings.HasPrefix(name, prefix) || len(name) < len(prefix)+attachmentSeqLen {
			continue
		}
		n, err := strconv.Atoi(name[len(prefix) : len(prefix)+attachmentSeqLen])
		if err != nil || n < 0 {
			continue
		}
		rest := name[len(prefix)+attachmentSeqLen:]
		if rest != "" && rest[0] != '.' {
			continue
		}
		if n > high {
			high = n
		}
	}
	return high + 1
}

type ownedAttachmentFile struct {
	*os.File
	directory *os.Root
	name      string
	rel       string
	complete  bool
}

// Hold the directory handle through cleanup: re-resolving its path after a
// rename or symlink replacement could remove a different file.
func createOwnedAttachmentFile(base, ext string) (*ownedAttachmentFile, error) {
	directory, err := openAttachmentRootIn(base)
	if err != nil {
		return nil, err
	}
	_ = fileutil.MarkUntrackedInRoot(directory)
	if !safeAttachmentExt.MatchString(ext) {
		ext = ".bin"
	}
	day := attachmentNow().Format("2006-01-02")
	seq := nextAttachmentSeq(directory, day)
	for range maxAttachmentCreateAttempts {
		name := fmt.Sprintf("%s-%0*d%s", day, attachmentSeqLen, seq, ext)
		f, err := directory.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if os.IsExist(err) {
			seq++
			continue
		}
		if err != nil {
			_ = directory.Close()
			return nil, err
		}
		return &ownedAttachmentFile{File: f, directory: directory, name: name,
			rel: filepath.Join(".reasonix", "attachments", name)}, nil
	}
	_ = directory.Close()
	return nil, fmt.Errorf("create unique attachment path")
}

func (f *ownedAttachmentFile) finish() error {
	if err := f.Close(); err != nil {
		return err
	}
	f.complete = true
	return nil
}

func (f *ownedAttachmentFile) cleanup() {
	_ = f.Close()
	if !f.complete {
		_ = f.directory.Remove(f.name)
	}
	_ = f.directory.Close()
}

func openAttachmentRootIn(base string) (*os.Root, error) {
	if strings.TrimSpace(base) == "" {
		base = "."
	}
	// codeql[go/path-injection] session attachment path under an internally managed store
	if err := os.MkdirAll(base, 0o755); err != nil {
		return nil, err
	}
	workspace, err := os.OpenRoot(base)
	if err != nil {
		return nil, err
	}
	defer workspace.Close()
	for _, name := range []string{".reasonix", filepath.Join(".reasonix", "attachments")} {
		if err := workspace.Mkdir(name, 0o755); err != nil && !os.IsExist(err) {
			return nil, err
		}
		info, err := workspace.Lstat(name)
		if err != nil {
			return nil, err
		}
		if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
			return nil, fmt.Errorf("attachment directory must be a directory without symlinks")
		}
	}
	return workspace.OpenRoot(filepath.Join(".reasonix", "attachments"))
}
