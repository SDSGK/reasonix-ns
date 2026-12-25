package console

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
)

// A directory with a build manifest is a project; a log or data folder is not.
func TestLooksLikeProject(t *testing.T) {
	dir := testenv.TempDir(t)
	if looksLikeProject(dir) {
		t.Fatal("empty dir must not be a project")
	}
	for _, name := range []string{"pom.xml", "package.json", "go.mod"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(""), 0o644); err != nil {
			t.Fatal(err)
		}
		if !looksLikeProject(dir) {
			t.Fatalf("%s should make the dir a project", name)
		}
		if err := os.Remove(filepath.Join(dir, name)); err != nil {
			t.Fatal(err)
		}
	}
}

func TestParseExternalListeners(t *testing.T) {
	out := []byte("p100\ncjava\nn127.0.0.1:3910\nn[::1]:3910\np200\nn*:8080\np0\nn*:1234\n")
	got := parseExternalListeners(out)
	want := []externalListener{{pid: 100, port: 3910}, {pid: 200, port: 8080}}
	if !slices.Equal(got, want) {
		t.Fatalf("listeners = %v, want %v", got, want)
	}
}

// A listener belongs to the directory its PID's cwd points at. Two projects
// declaring the same port must never both inherit the same socket.
func TestDiscoverExternalServicesAttributesByCWD(t *testing.T) {
	home := testenv.TempDir(t)
	appA := filepath.Join(home, "projects", "app-a")
	appB := filepath.Join(home, "projects", "app-b")
	logs := filepath.Join(home, "projects", "logs")
	for _, dir := range []string{appA, appB, logs} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, dir := range []string{appA, appB} {
		if err := os.WriteFile(filepath.Join(dir, "vite.config.ts"), []byte(""), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	cwds := map[int]string{
		100: appA,
		200: logs,
		300: "/var/tmp/system-daemon",
	}
	listeners := func(context.Context) ([]byte, error) {
		return []byte("p100\nn127.0.0.1:3910\np200\nn127.0.0.1:5000\np300\nn*:7000\n"), nil
	}
	cwd := func(_ context.Context, pid int) (string, error) {
		return cwds[pid], nil
	}
	got := discoverExternalServices(externalProbe{listeners: listeners, cwd: cwd, home: home})
	want := []ExternalService{{Dir: appA, PID: 100, Port: 3910}}
	if !slices.Equal(got, want) {
		t.Fatalf("services = %v, want %v", got, want)
	}
	for _, s := range got {
		if s.Dir == appB {
			t.Fatalf("sibling project must not inherit port 3910: %+v", s)
		}
	}
}

// Cwd probes run concurrently, bounded by the worker pool.
func TestDiscoverExternalServicesParallelCWD(t *testing.T) {
	home := testenv.TempDir(t)
	dir := filepath.Join(home, "projects", "svc")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "go.mod"), []byte(""), 0o644); err != nil {
		t.Fatal(err)
	}
	const count = 10
	var body []byte
	for i := range count {
		body = append(body, []byte("p"+strconv.Itoa(100+i)+"\nn*:8080\n")...)
	}
	probe := externalProbe{
		listeners: func(context.Context) ([]byte, error) { return body, nil },
		cwd: func(_ context.Context, _ int) (string, error) {
			time.Sleep(30 * time.Millisecond)
			return dir, nil
		},
		home:    home,
		workers: count,
	}
	start := time.Now()
	got := discoverExternalServices(probe)
	elapsed := time.Since(start)
	if len(got) != 1 || got[0].Dir != dir {
		t.Fatalf("services = %v, want one service in %s", got, dir)
	}
	if elapsed > 180*time.Millisecond {
		t.Fatalf("cwd probes appear serial: %v for %d probes", elapsed, count)
	}
}
