package serve

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/state/workspacelist"
)

// addRememberedProject puts a folder in the sidebar's remembered list — the
// set of projects the person added to the app, as opposed to folders the
// current workspace granted.
func addRememberedProject(t *testing.T, dir string) {
	t.Helper()
	path := filepath.Join(configMemoryUserDir(t), workspacelist.FileName)
	if err := workspacelist.Update(context.Background(), path, false, func(l *workspacelist.List) error {
		l.Paths = append(l.Paths, dir)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

func configMemoryUserDir(t *testing.T) string {
	t.Helper()
	// grantedFileServer sets REASONIX_HOME to a fresh temp dir with t.Setenv.
	dir := os.Getenv("REASONIX_HOME")
	if dir == "" {
		t.Fatal("REASONIX_HOME is not set")
	}
	// MemoryUserDir resolves under the process roots; the test's HOME is that
	// temp dir, so the state file lives there.
	return dir
}

func listFiles(t *testing.T, srv *httptest.Server, path, root string) (int, workspaceListing, Reason) {
	t.Helper()
	q := url.Values{}
	if path != "" {
		q.Set("path", path)
	}
	if root != "" {
		q.Set("root", root)
	}
	resp, err := http.Get(srv.URL + "/workspace/files?" + q.Encode())
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var listing workspaceListing
	var why Reason
	if resp.StatusCode == http.StatusOK {
		_ = json.NewDecoder(resp.Body).Decode(&listing)
	} else {
		_ = json.NewDecoder(resp.Body).Decode(&why)
	}
	return resp.StatusCode, listing, why
}

// A project the person added to the app is readable from any workspace: its
// file tree opens and its files read as read-only references, so it can be
// dragged into another project's turn. A folder nobody added stays refused.
func TestRememberedProjectTreeIsReadableFromAnotherWorkspace(t *testing.T) {
	srv, _, _, remembered := grantedFileServer(t)
	if err := os.WriteFile(filepath.Join(remembered, "notes.md"), []byte("# from B\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	addRememberedProject(t, remembered)

	status, listing, why := listFiles(t, srv, "", remembered)
	if status != http.StatusOK {
		t.Fatalf("listing a remembered project: status %d, reason %+v", status, why)
	}
	found := false
	for _, f := range listing.Files {
		if f == "notes.md" {
			found = true
		}
	}
	if !found {
		t.Fatalf("remembered project's file not listed: %+v", listing)
	}

	status, file, _ := readFile(t, srv, "notes.md", remembered)
	if status != http.StatusOK || file.Content != "# from B\n" || !file.ReadOnly {
		t.Fatalf("reading a remembered project's file: status %d, file %+v", status, file)
	}
}

func TestUnrememberedProjectTreeIsRefused(t *testing.T) {
	srv, _, _, stranger := grantedFileServer(t)
	if err := os.WriteFile(filepath.Join(stranger, "secret.md"), []byte("no\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	status, _, why := listFiles(t, srv, "", stranger)
	if status != http.StatusForbidden || why.Code != "workspace.root_not_granted" {
		t.Fatalf("listing an unremembered folder: status %d, reason %+v", status, why)
	}
}
