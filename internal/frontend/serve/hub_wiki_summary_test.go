package serve

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"

	"reasonix/internal/base/testenv"
	"reasonix/internal/state/projectwiki"
)

// wikiProject writes a project whose scan produces facts of every kind a
// narrative has to leave alone.
func wikiProject(t *testing.T) string {
	t.Helper()
	root := testenv.TempDir(t)
	for path, body := range map[string]string{
		"package.json":        `{"name":"demo","description":"a demo","scripts":{"dev":"vite","test":"vitest"},"dependencies":{"vue":"^3.5.0"},"devDependencies":{"vitest":"^2.0.0"}}`,
		"pnpm-lock.yaml":      "lockfileVersion: '9.0'\n",
		"src/main.ts":         "export const main = 1;\n",
		"docs/readme.md":      "# demo\n",
		"src/lib/helper.ts":   "export const helper = 2;\n",
		"scripts/build.sh":    "#!/bin/sh\n",
		"src/components/a.ts": "export const a = 3;\n",
	} {
		full := filepath.Join(root, filepath.FromSlash(path))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return root
}

// wikiCall sends one request to a hub and reads the wiki view it answers with.
func wikiCall(t *testing.T, srv *httptest.Server, method, path string, body any) (int, wikiView) {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest(method, srv.URL+path, bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var view wikiView
	if resp.StatusCode == http.StatusOK {
		if err := json.NewDecoder(resp.Body).Decode(&view); err != nil {
			t.Fatal(err)
		}
	}
	return resp.StatusCode, view
}

func wikiHub(t *testing.T) *httptest.Server {
	t.Helper()
	t.Setenv("REASONIX_HOME", testenv.TempDir(t))
	srv := httptest.NewServer(operatorHandler(NewHub(HubOptions{})))
	t.Cleanup(srv.Close)
	return srv
}

// The narrative is written beside the scan, never over it: every fact the scan
// learned comes back exactly as it was, and only the summary is new.
func TestWikiSummaryLeavesTheScannedFactsAlone(t *testing.T) {
	srv := wikiHub(t)
	root := wikiProject(t)

	if status, _ := wikiCall(t, srv, http.MethodPost, "/tree/workspaces/wiki", map[string]string{"root": root}); status != http.StatusOK {
		t.Fatalf("generate = %d, want 200", status)
	}
	before, ok, err := projectwiki.Load(root)
	if err != nil || !ok {
		t.Fatalf("load after generate: ok=%v err=%v", ok, err)
	}
	if len(before.Dependencies) == 0 || len(before.Languages) == 0 || len(before.TopDirs) == 0 || len(before.Scripts) == 0 {
		t.Fatalf("the fixture scanned too little to prove anything: %+v", before)
	}

	const narrative = "这是一个演示项目：Vite + Vue，入口在 src/main.ts，用 vitest 跑测试。"
	status, view := wikiCall(t, srv, http.MethodPut, "/tree/workspaces/wiki/summary",
		map[string]string{"root": root, "summary": narrative})
	if status != http.StatusOK {
		t.Fatalf("summary = %d, want 200", status)
	}
	if view.Summary != narrative {
		t.Fatalf("view summary = %q", view.Summary)
	}
	if view.Dependencies != len(before.Dependencies) {
		t.Fatalf("view dependencies = %d, want %d", view.Dependencies, len(before.Dependencies))
	}

	after, ok, err := projectwiki.Load(root)
	if err != nil || !ok {
		t.Fatalf("load after summary: ok=%v err=%v", ok, err)
	}
	if after.Summary != narrative {
		t.Fatalf("stored summary = %q", after.Summary)
	}
	for _, tc := range []struct {
		name      string
		want, got any
	}{
		{"dependencies", before.Dependencies, after.Dependencies},
		{"top dirs", before.TopDirs, after.TopDirs},
		{"languages", before.Languages, after.Languages},
		{"scripts", before.Scripts, after.Scripts},
		{"package managers", before.PackageManagers, after.PackageManagers},
		{"entrypoints", before.Entrypoints, after.Entrypoints},
		{"key paths", before.KeyPaths, after.KeyPaths},
		{"conventions", before.Conventions, after.Conventions},
		{"fingerprint", before.Fingerprint, after.Fingerprint},
		{"generator", before.Generator, after.Generator},
	} {
		if !reflect.DeepEqual(tc.want, tc.got) {
			t.Fatalf("%s changed: %+v, want %+v", tc.name, tc.got, tc.want)
		}
	}
	if !after.GeneratedAt.After(before.GeneratedAt) {
		t.Fatalf("generated at = %v, want later than %v", after.GeneratedAt, before.GeneratedAt)
	}
}

// A model that writes far more than a narrative is cut to the budget, and the
// cut never lands inside a character.
func TestWikiSummaryCutsAnOverlongNarrative(t *testing.T) {
	srv := wikiHub(t)
	root := wikiProject(t)
	if status, _ := wikiCall(t, srv, http.MethodPost, "/tree/workspaces/wiki", map[string]string{"root": root}); status != http.StatusOK {
		t.Fatalf("generate = %d, want 200", status)
	}
	before, _, err := projectwiki.Load(root)
	if err != nil {
		t.Fatal(err)
	}

	status, view := wikiCall(t, srv, http.MethodPut, "/tree/workspaces/wiki/summary",
		map[string]string{"root": root, "summary": strings.Repeat("叙", projectwiki.SummaryLimit*2)})
	if status != http.StatusOK {
		t.Fatalf("summary = %d, want 200", status)
	}
	if n := utf8.RuneCountInString(view.Summary); n != projectwiki.SummaryLimit {
		t.Fatalf("view summary is %d chars, budget is %d", n, projectwiki.SummaryLimit)
	}
	after, ok, err := projectwiki.Load(root)
	if err != nil || !ok {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
	if n := utf8.RuneCountInString(after.Summary); n != projectwiki.SummaryLimit {
		t.Fatalf("stored summary is %d chars, budget is %d", n, projectwiki.SummaryLimit)
	}
	if !utf8.ValidString(after.Summary) {
		t.Fatal("stored summary is not valid UTF-8")
	}
	if !reflect.DeepEqual(before.Dependencies, after.Dependencies) {
		t.Fatalf("dependencies changed: %+v", after.Dependencies)
	}
}

// A narrative with no scan under it would be a wiki that says nothing about the
// project, so the route refuses and writes nothing at all.
func TestWikiSummaryNeedsAScannedWiki(t *testing.T) {
	srv := wikiHub(t)
	root := wikiProject(t)

	status, _ := wikiCall(t, srv, http.MethodPut, "/tree/workspaces/wiki/summary",
		map[string]string{"root": root, "summary": "一段没有清单可挂的叙述"})
	if status != http.StatusConflict {
		t.Fatalf("summary = %d, want 409", status)
	}
	if _, err := os.Stat(projectwiki.MetaPath(root)); !os.IsNotExist(err) {
		t.Fatalf("wiki.json exists after a refused summary: %v", err)
	}
}

// A summary that cannot be written leaves the wiki exactly as the scan left it:
// no half-written file, no lost facts, no summary from an earlier run.
func TestWikiSummaryRefusalLeavesTheWikiIntact(t *testing.T) {
	srv := wikiHub(t)
	root := wikiProject(t)
	if status, _ := wikiCall(t, srv, http.MethodPost, "/tree/workspaces/wiki", map[string]string{"root": root}); status != http.StatusOK {
		t.Fatalf("generate = %d, want 200", status)
	}
	if status, _ := wikiCall(t, srv, http.MethodPut, "/tree/workspaces/wiki/summary",
		map[string]string{"root": root, "summary": "第一段叙述"}); status != http.StatusOK {
		t.Fatalf("summary = %d, want 200", status)
	}
	before, ok, err := projectwiki.Load(root)
	if err != nil || !ok {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
	raw, err := os.ReadFile(projectwiki.MetaPath(root))
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name string
		body map[string]string
	}{
		{"a project that is not there", map[string]string{"root": filepath.Join(root, "missing"), "summary": "叙述"}},
		{"an empty narrative", map[string]string{"root": root, "summary": "   "}},
	} {
		if status, _ := wikiCall(t, srv, http.MethodPut, "/tree/workspaces/wiki/summary", tc.body); status == http.StatusOK {
			t.Fatalf("%s: summary = 200, want a refusal", tc.name)
		}
		after, ok, err := projectwiki.Load(root)
		if err != nil || !ok {
			t.Fatalf("%s: load: ok=%v err=%v", tc.name, ok, err)
		}
		if !reflect.DeepEqual(before, after) {
			t.Fatalf("%s: the wiki changed: %+v, want %+v", tc.name, after, before)
		}
		now, err := os.ReadFile(projectwiki.MetaPath(root))
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(raw, now) {
			t.Fatalf("%s: wiki.json was rewritten", tc.name)
		}
	}
}
