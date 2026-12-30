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

func TestProbePortScheme(t *testing.T) {
	plain := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "ok") }))
	defer plain.Close()
	if got := probePortScheme(listenerPort(t, plain.Listener)); got != "http" {
		t.Fatalf("plain server scheme = %q, want http", got)
	}
	tlsSrv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "ok") }))
	defer tlsSrv.Close()
	if got := probePortScheme(listenerPort(t, tlsSrv.Listener)); got != "https" {
		t.Fatalf("TLS server scheme = %q, want https", got)
	}
	if got := probePortScheme(0); got != "" {
		t.Fatalf("invalid port scheme = %q, want empty", got)
	}
}

func TestRuntimeURLScheme(t *testing.T) {
	dir := testenv.TempDir(t)
	logPath := filepath.Join(dir, procLogFile)
	log := "  ➜  Local:   http://localhost:2233/\n  ➜  Local:   https://localhost:5173/\n"
	if err := os.WriteFile(logPath, []byte(log), 0o644); err != nil {
		t.Fatal(err)
	}
	port, ok := parseRuntimePort(logPath)
	if !ok || port != 5173 {
		t.Fatalf("parseRuntimePort = %d, %v; want 5173, true", port, ok)
	}
	if got := parseRuntimeScheme(logPath); got != "https" {
		t.Fatalf("parseRuntimeScheme = %q, want https", got)
	}
	got := projectAccessURL(Project{ContextPath: "/app"}, dir, port, false)
	if got != "https://127.0.0.1:5173/app" {
		t.Fatalf("projectAccessURL = %q, want https://127.0.0.1:5173/app", got)
	}
}

func listenerPort(t *testing.T, ln net.Listener) int {
	t.Helper()
	return ln.Addr().(*net.TCPAddr).Port
}
