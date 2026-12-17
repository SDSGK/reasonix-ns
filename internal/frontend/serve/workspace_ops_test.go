package serve

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func opOf(t *testing.T, srv *httptest.Server, body string) (int, opResult, Reason) {
	t.Helper()
	resp, err := http.Post(srv.URL+"/workspace/op", "application/json", strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out opResult
	var why Reason
	if resp.StatusCode == http.StatusOK {
		if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
			t.Fatal(err)
		}
	} else {
		_ = json.NewDecoder(resp.Body).Decode(&why)
	}
	return resp.StatusCode, out, why
}

func TestWorkspaceOpDeleteGoesToTrash(t *testing.T) {
	srv, work, _, _ := grantedFileServer(t)
	if err := os.WriteFile(filepath.Join(work, "note.md"), []byte("keep me\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	status, out, why := opOf(t, srv, `{"action":"delete","path":"note.md"}`)
	if status != http.StatusOK || !strings.HasPrefix(out.Trashed, ".trash/") {
		t.Fatalf("delete: status %d, result %+v, reason %+v", status, out, why)
	}
	if _, err := os.Stat(filepath.Join(work, "note.md")); !os.IsNotExist(err) {
		t.Fatalf("source still present after trash: %v", err)
	}
	recovered := filepath.Join(work, filepath.FromSlash(out.Trashed))
	data, err := os.ReadFile(recovered)
	if err != nil || string(data) != "keep me\n" {
		t.Fatalf("trashed file not recoverable at %s: %v %q", recovered, err, data)
	}
}

func TestWorkspaceOpRefusesOutsideAndRoot(t *testing.T) {
	srv, _, _, other := grantedFileServer(t)
	for _, body := range []string{
		`{"action":"delete","path":"../` + filepath.Base(other) + `/secret.md"}`,
		`{"action":"delete","path":"/etc/hosts"}`,
		`{"action":"delete","path":"."}`,
		`{"action":"mkdir","path":"..","name":"x"}`,
		`{"action":"copy","path":"own.md","to":"../escape.md"}`,
	} {
		status, _, why := opOf(t, srv, body)
		if status == http.StatusOK {
			t.Errorf("%s: expected a refusal, got 200", body)
		}
		if why.Code == "" {
			t.Errorf("%s: no reason code", body)
		}
	}
}

func TestWorkspaceOpCopyMoveMkdir(t *testing.T) {
	srv, work, _, _ := grantedFileServer(t)
	if status, _, why := opOf(t, srv, `{"action":"mkdir","path":"","name":"notes"}`); status != http.StatusOK {
		t.Fatalf("mkdir: %d %+v", status, why)
	}
	if status, _, why := opOf(t, srv, `{"action":"copy","path":"own.md","to":"notes/copy.md"}`); status != http.StatusOK {
		t.Fatalf("copy: %d %+v", status, why)
	}
	if data, err := os.ReadFile(filepath.Join(work, "notes", "copy.md")); err != nil || string(data) != "# own\n" {
		t.Fatalf("copy content: %v %q", err, data)
	}
	if status, _, why := opOf(t, srv, `{"action":"rename","path":"notes/copy.md","to":"notes/renamed.md"}`); status != http.StatusOK {
		t.Fatalf("rename: %d %+v", status, why)
	}
	if _, err := os.Stat(filepath.Join(work, "notes", "copy.md")); !os.IsNotExist(err) {
		t.Fatalf("old name still present: %v", err)
	}
}

func TestWorkspaceOpRefusesSymlinkEscape(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("creating a symlink needs a privilege on Windows")
	}
	srv, work, _, other := grantedFileServer(t)
	if err := os.Symlink(filepath.Join(other, "secret.md"), filepath.Join(work, "link.md")); err != nil {
		t.Fatal(err)
	}
	// Deleting through a link that points out must be refused.
	status, _, why := opOf(t, srv, `{"action":"delete","path":"link.md"}`)
	if status == http.StatusOK {
		t.Fatalf("symlink escape was accepted: %+v", why)
	}
}
