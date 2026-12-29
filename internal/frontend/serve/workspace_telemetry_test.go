package serve

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/frontend/console"
)

func workspaceTestRuntime(t *testing.T) (*kernelConsoleRuntime, string) {
	t.Helper()
	home := testenv.TempDir(t)
	store, err := console.NewStore(filepath.Join(home, "console"))
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(home, "demo-ui")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(`{"name":"demo-ui","scripts":{"dev":"vite"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	return &kernelConsoleRuntime{store: store, root: store.Root(), workspaceDirs: map[string]string{}}, dir
}

// A workspace star's telemetry must resolve its directory and read the single
// runtime/<id>/process.json path — passing RuntimeBase() added a second
// "runtime" segment and made every /console/metrics poll fail.
func TestWorkspaceMetricsReadsProcessJSON(t *testing.T) {
	rt, dir := workspaceTestRuntime(t)
	listed := rt.InspectDirs([]string{dir})
	if len(listed) != 1 {
		t.Fatalf("InspectDirs = %d projects, want 1", len(listed))
	}
	id := listed[0].ID
	// InspectDirs populates workspaceDirs; simulate a live process recorded
	// under the store root's runtime/<id>/process.json.
	rd := filepath.Join(rt.store.Root(), "runtime", id)
	if err := os.MkdirAll(rd, 0o755); err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]any{
		"pid": os.Getpid(), "port": 3999, "startedAt": time.Now().UTC().Format(time.RFC3339),
	})
	if err := os.WriteFile(filepath.Join(rd, "process.json"), body, 0o644); err != nil {
		t.Fatal(err)
	}
	live, err := console.InspectProject(dir, rt.store.Root())
	if err != nil || live.Status.PID == nil || *live.Status.PID != os.Getpid() {
		t.Fatalf("InspectProject missed process.json: pid=%v err=%v", live.Status.PID, err)
	}
	m, err := rt.Metrics(id)
	if err != nil {
		// Restricted sandboxes may forbid spawning /bin/ps; the fact that we
		// reached the sampler proves the runtime path was resolved correctly.
		if !strings.Contains(err.Error(), "ps pid") {
			t.Fatalf("Metrics(%s) failed before sampling: %v", id, err)
		}
		return
	}
	if m == nil || m.PID != os.Getpid() || m.CPUPercent == nil || m.RSSMb == nil {
		t.Fatalf("Metrics = %+v, want live CPU/RSS for pid %d", m, os.Getpid())
	}
}

// With no saved per-project config the detail page must still echo the global
// defaults (JDK, heap, JVM/build args) that launch will actually use.
func TestInspectDirsEchoesInheritedDefaults(t *testing.T) {
	rt, dir := workspaceTestRuntime(t)
	set, err := rt.store.LoadSettings()
	if err != nil {
		t.Fatal(err)
	}
	set.DefaultJDK = "jdk17"
	set.DefaultXmx = "1g"
	set.DefaultXms = "512m"
	set.DefaultVMArgs = "-Dfile.encoding=UTF-8"
	set.DefaultBuildArgs = "clean package -DskipTests"
	if err := rt.store.SaveSettings(set); err != nil {
		t.Fatal(err)
	}
	listed := rt.InspectDirs([]string{dir})
	if len(listed) != 1 {
		t.Fatalf("InspectDirs = %d projects, want 1", len(listed))
	}
	p := listed[0]
	if p.Xmx != "1g" || p.Xms != "512m" || p.VMArgs != "-Dfile.encoding=UTF-8" || p.BuildArgs != "clean package -DskipTests" {
		t.Fatalf("inherited defaults missing: xmx=%q xms=%q vm=%q build=%q", p.Xmx, p.Xms, p.VMArgs, p.BuildArgs)
	}
	cfg, err := rt.ProjectConfig(p.ID)
	if err != nil || cfg.Xmx != "" {
		t.Fatalf("ProjectConfig = %+v err=%v, want empty override", cfg, err)
	}
}

func TestGetProjectConfigRouteReturnsOverrides(t *testing.T) {
	rt, dir := workspaceTestRuntime(t)
	listed := rt.InspectDirs([]string{dir})
	id := listed[0].ID
	const note = "这颗星球单独配置"
	if err := rt.SaveProjectConfig(id, console.ProjectConfig{Enabled: true, Notes: note, Xmx: "2g"}); err != nil {
		t.Fatal(err)
	}
	routes, _ := newConsoleTestRoutes(t, rt)
	mux := http.NewServeMux()
	routes.Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/console/config/"+id, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /console/config status=%d body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), note) || !strings.Contains(rec.Body.String(), "2g") {
		t.Fatalf("GET /console/config body=%s, want saved overrides", rec.Body.String())
	}
}
