package control

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

func TestDeleteAttachmentFileRemovesOnlyPlainStoreFiles(t *testing.T) {
	dir := testenv.TempDir(t)
	store := filepath.Join(dir, ".reasonix", "attachments")
	if err := os.MkdirAll(store, 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(name, body string) string {
		t.Helper()
		p := filepath.Join(store, name)
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	png := write("2026-12-30-000001.png", "png")
	dot := write(".gitignore", "*")
	if err := os.Mkdir(filepath.Join(store, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := DeleteAttachmentFile(dir, "2026-12-30-000001.png"); err != nil {
		t.Fatalf("delete stored file: %v", err)
	}
	if _, err := os.Stat(png); !os.IsNotExist(err) {
		t.Fatalf("deleted file still present: %v", err)
	}
	if err := DeleteAttachmentFile(dir, "2026-12-30-000001.png"); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("second delete = %v, want os.ErrNotExist", err)
	}
	for _, bad := range []string{"", "../2026-12-30-000001.png", "a/b", ".gitignore", "sub"} {
		if err := DeleteAttachmentFile(dir, bad); !errors.Is(err, os.ErrInvalid) && !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("DeleteAttachmentFile(%q) = %v, want refusal", bad, err)
		}
	}
	if _, err := os.Stat(dot); err != nil {
		t.Fatalf("dot file should be untouched: %v", err)
	}
	if _, err := os.Stat(filepath.Join(store, "sub")); err != nil {
		t.Fatalf("directory should be untouched: %v", err)
	}
	// No store at all answers not-found rather than creating anything.
	if err := DeleteAttachmentFile(testenv.TempDir(t), "2026-12-30-000001.png"); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("delete in a workspace without a store = %v, want os.ErrNotExist", err)
	}
}
