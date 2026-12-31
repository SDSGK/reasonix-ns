package control

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
)

const tinyPNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

// fixAttachmentClock pins the local day the attachment names are derived from.
func fixAttachmentClock(t *testing.T, when time.Time) {
	t.Helper()
	oldNow := attachmentNow
	attachmentNow = func() time.Time { return when }
	t.Cleanup(func() { attachmentNow = oldNow })
}

func TestAttachmentNamesFollowTheLocalDayAndSequence(t *testing.T) {
	t.Chdir(testenv.TempDir(t))
	fixAttachmentClock(t, time.Date(2026, 12, 30, 9, 15, 0, 0, time.Local))

	rel, err := SaveImageBytes("image/png", mustBase64(t, tinyPNG))
	if err != nil {
		t.Fatalf("SaveImageBytes: %v", err)
	}
	if rel != filepath.Join(".reasonix", "attachments", "2026-12-30-000001.png") {
		t.Fatalf("first image stored at %q", rel)
	}
	text, err := SaveTextAttachmentInRoot(".", "pasted notes")
	if err != nil {
		t.Fatalf("SaveTextAttachmentInRoot: %v", err)
	}
	if text != filepath.Join(".reasonix", "attachments", "2026-12-30-000002.md") {
		t.Fatalf("pasted text stored at %q", text)
	}
	raw, err := SaveAttachmentBytesInRoot(".", "archive.tar", []byte("bytes"))
	if err != nil {
		t.Fatalf("SaveAttachmentBytesInRoot: %v", err)
	}
	if raw != filepath.Join(".reasonix", "attachments", "2026-12-30-000003.tar") {
		t.Fatalf("pasted file stored at %q", raw)
	}
}

func TestAttachmentSequenceContinuesPastExistingFilesAndResetsNextDay(t *testing.T) {
	root := testenv.TempDir(t)
	t.Chdir(root)
	if err := ensureAttachmentRoot(); err != nil {
		t.Fatal(err)
	}
	existing := filepath.Join(".reasonix", "attachments", "2026-12-30-000007.png")
	if err := os.WriteFile(existing, []byte("keep"), 0o644); err != nil {
		t.Fatal(err)
	}
	fixAttachmentClock(t, time.Date(2026, 12, 30, 23, 59, 0, 0, time.Local))

	rel, f, err := createAttachmentFile(".png")
	if err != nil {
		t.Fatalf("createAttachmentFile: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(".reasonix", "attachments", "2026-12-30-000008.png"); rel != want {
		t.Fatalf("existing file not counted: got %q, want %q", rel, want)
	}
	if got, err := os.ReadFile(existing); err != nil || string(got) != "keep" {
		t.Fatalf("existing attachment was overwritten: %q (err %v)", got, err)
	}

	fixAttachmentClock(t, time.Date(2026, 12, 31, 0, 1, 0, 0, time.Local))
	next, f, err := createAttachmentFile(".png")
	if err != nil {
		t.Fatalf("createAttachmentFile next day: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(".reasonix", "attachments", "2026-12-31-000001.png"); next != want {
		t.Fatalf("next day did not start from 000001: got %q, want %q", next, want)
	}
}

func TestConcurrentAttachmentSavesNeverShareAName(t *testing.T) {
	t.Chdir(testenv.TempDir(t))
	fixAttachmentClock(t, time.Date(2026, 12, 30, 8, 0, 0, 0, time.Local))
	raw := mustBase64(t, tinyPNG)

	const workers = 8
	paths := make(chan string, workers)
	var wg sync.WaitGroup
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rel, err := SaveImageBytes("image/png", raw)
			if err != nil {
				t.Errorf("SaveImageBytes: %v", err)
				return
			}
			paths <- rel
		}()
	}
	wg.Wait()
	close(paths)

	seen := map[string]bool{}
	for rel := range paths {
		if seen[rel] {
			t.Fatalf("two saves shared %q", rel)
		}
		seen[rel] = true
	}
	if len(seen) != workers {
		t.Fatalf("saved %d files, want %d", len(seen), workers)
	}
	saved, err := filepath.Glob(filepath.Join(".reasonix", "attachments", "2026-12-30-*.png"))
	if err != nil || len(saved) != workers {
		t.Fatalf("directory has %d saves (err %v), want %d: %v", len(saved), err, workers, saved)
	}
}

func TestSaveAttachmentBytesSniffsExtensionWhenTheNameHasNone(t *testing.T) {
	root := testenv.TempDir(t)
	t.Chdir(root)
	fixAttachmentClock(t, time.Date(2026, 12, 30, 12, 0, 0, 0, time.Local))

	rel, err := SaveAttachmentBytesInRoot(".", "pasted-image", mustBase64(t, tinyPNG))
	if err != nil {
		t.Fatalf("SaveAttachmentBytesInRoot: %v", err)
	}
	if !strings.HasSuffix(rel, "2026-12-30-000001.png") {
		t.Fatalf("unsupported name lost its sniffed extension: %q", rel)
	}
}

func mustBase64(t *testing.T, s string) []byte {
	t.Helper()
	raw, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}
