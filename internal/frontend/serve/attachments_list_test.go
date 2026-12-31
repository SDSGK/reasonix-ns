package serve

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/config"
	"reasonix/internal/session/control"
)

func listAttachments(t *testing.T, base string) (int, []control.StoredAttachmentFile) {
	t.Helper()
	resp, err := http.Get(base + "/attachments/files")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out struct {
		Files []control.StoredAttachmentFile `json:"files"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	return resp.StatusCode, out.Files
}

func TestAttachmentFilesListsThePasteStoreAndToleratesAnEmptyOne(t *testing.T) {
	dir := testenv.TempDir(t)
	bc := NewBroadcaster()
	ctrl := control.New(control.Options{Runner: fakeRunner{}, Sink: bc, WorkspaceRoot: dir})
	srv := httptest.NewServer(operatorHandler(New(ctrl, bc, config.ServeConfig{})))
	defer srv.Close()

	status, files := listAttachments(t, srv.URL)
	if status != http.StatusOK || len(files) != 0 {
		t.Fatalf("no store yet: status %d, files %v", status, files)
	}

	store := filepath.Join(dir, ".reasonix", "attachments")
	if err := os.MkdirAll(store, 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(store, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("2026-12-30-000001.png", "png")
	write("2026-12-30-000002.md", "long pasted text")
	write(".gitignore", "*")
	if err := os.Mkdir(filepath.Join(store, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}

	status, files = listAttachments(t, srv.URL)
	if status != http.StatusOK || len(files) != 2 {
		t.Fatalf("status %d, files %+v", status, files)
	}
	byName := map[string]control.StoredAttachmentFile{}
	for _, f := range files {
		byName[f.Name] = f
	}
	png, md := byName["2026-12-30-000001.png"], byName["2026-12-30-000002.md"]
	if png.Path != ".reasonix/attachments/2026-12-30-000001.png" || png.Size != 3 || !png.Image || png.Mtime == 0 {
		t.Fatalf("png entry = %+v", png)
	}
	if md.Path != ".reasonix/attachments/2026-12-30-000002.md" || md.Image || md.Size == 0 {
		t.Fatalf("md entry = %+v", md)
	}
}
