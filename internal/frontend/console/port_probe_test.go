package console

import (
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"reasonix/internal/base/testenv"
)

func TestProjectIdentityNames(t *testing.T) {
	dir := testenv.TempDir(t)
	if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(`{"name":"audio-analysis-ui"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "pom.xml"), []byte(`<project><artifactId>order-service</artifactId><name>Order Portal</name></project>`), 0o644); err != nil {
		t.Fatal(err)
	}
	names := projectIdentityNames(dir)
	joined := fmt.Sprint(names)
	for _, want := range []string{"audio-analysis-ui", "order-service", "Order Portal"} {
		if !slices.Contains(names, want) {
			t.Fatalf("projectIdentityNames = %s, missing %q", joined, want)
		}
	}
	if got := projectIdentityNames(filepath.Join(dir, "web")); slices.Contains(got, "web") {
		t.Fatalf("generic directory name should be skipped: %v", got)
	}
}

func TestProbePortServesProject(t *testing.T) {
	dir := testenv.TempDir(t)
	if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(`{"name":"audio-analysis-ui"}`), 0o644); err != nil {
		t.Fatal(err)
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `<html><title>audio-analysis-ui</title><body>Vite app</body></html>`)
	}))
	defer srv.Close()
	port := listenerPort(t, srv.Listener)
	if !ProbePortServesProject(dir, port) {
		t.Fatal("a page carrying the project's own name should match")
	}

	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `<html><title>someone else</title></html>`)
	}))
	defer other.Close()
	if ProbePortServesProject(dir, listenerPort(t, other.Listener)) {
		t.Fatal("an unrelated page must not match")
	}
	if ProbePortServesProject(dir, 0) {
		t.Fatal("invalid port must not match")
	}
}

func listenerPort(t *testing.T, ln net.Listener) int {
	t.Helper()
	return ln.Addr().(*net.TCPAddr).Port
}
