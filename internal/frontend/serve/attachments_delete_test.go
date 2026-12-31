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

func TestAttachmentFilesCanBeDeletedThroughTheApi(t *testing.T) {
	dir := testenv.TempDir(t)
	bc := NewBroadcaster()
	ctrl := control.New(control.Options{Runner: fakeRunner{}, Sink: bc, WorkspaceRoot: dir})
	srv := httptest.NewServer(operatorHandler(New(ctrl, bc, config.ServeConfig{})))
	defer srv.Close()

	store := filepath.Join(dir, ".reasonix", "attachments")
	if err := os.MkdirAll(store, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(store, "2026-12-30-000001.png"), []byte("png"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(store, "2026-12-30-000002.md"), []byte("note"), 0o644); err != nil {
		t.Fatal(err)
	}
	del := func(query string) *http.Response {
		t.Helper()
		req, err := http.NewRequest(http.MethodDelete, srv.URL+"/attachments/files?"+query, nil)
		if err != nil {
			t.Fatal(err)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return resp
	}

	resp := del("name=2026-12-30-000001.png")
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("delete status = %d, want 204", resp.StatusCode)
	}
	if _, err := os.Stat(filepath.Join(store, "2026-12-30-000001.png")); !os.IsNotExist(err) {
		t.Fatalf("deleted file still present: %v", err)
	}
	status, files := listAttachments(t, srv.URL)
	if status != http.StatusOK || len(files) != 1 || files[0].Name != "2026-12-30-000002.md" {
		t.Fatalf("after delete: status %d, files %+v", status, files)
	}

	resp = del("name=2026-12-30-000001.png")
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("deleting a missing file = %d, want 404", resp.StatusCode)
	}
	var reason struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&reason); err != nil || reason.Code != "attachment.not_found" {
		t.Fatalf("missing file refusal = %q (%v)", reason.Code, err)
	}
	resp = del("name=../secret")
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("traversal delete = %d, want 400", resp.StatusCode)
	}
}
