package serve

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/tool"
	"reasonix/internal/frontend/console"
)

func galaxyTestRuntime(t *testing.T) (*kernelConsoleRuntime, string) {
	t.Helper()
	root := testenv.TempDir(t)
	store, err := console.NewStore(filepath.Join(root, "console"))
	if err != nil {
		t.Fatal(err)
	}
	projectDir := filepath.Join(root, "webapp")
	if err := os.MkdirAll(projectDir, 0o755); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]string{
		"package.json":   `{"name":"webapp","scripts":{"dev":"vite"}}`,
		"vite.config.ts": "export default {}",
	} {
		if err := os.WriteFile(filepath.Join(projectDir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	settings := console.DefaultSettings()
	settings.ExtraProjects = []string{projectDir}
	if err := store.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	return &kernelConsoleRuntime{store: store, root: store.Root()}, projectDir
}

func TestGalaxyBackendListAndConfigure(t *testing.T) {
	k, _ := galaxyTestRuntime(t)
	ctx := context.Background()

	rows, err := k.GalaxyList("")
	if err != nil || len(rows) != 1 {
		t.Fatalf("GalaxyList = %+v, %v; want one project", rows, err)
	}
	p := rows[0]
	if p.Name != "webapp" || p.Status != string(console.StateStopped) || !p.Runnable {
		t.Fatalf("unexpected project view: %+v", p)
	}
	if rows, err := k.GalaxyList("webapp"); err != nil || len(rows) != 1 {
		t.Fatalf("filtered GalaxyList = %+v, %v", rows, err)
	}
	if rows, err := k.GalaxyList("nomatch"); err != nil || len(rows) != 0 {
		t.Fatalf("nonmatching GalaxyList = %+v, %v", rows, err)
	}

	pre := "source ~/.nvm/nvm.sh && nvm use 18"
	got, err := k.GalaxyConfigure(ctx, p.ID, pre)
	if err != nil {
		t.Fatal(err)
	}
	if got.PreLaunchCommand != pre {
		t.Fatalf("configured command = %q, want %q", got.PreLaunchCommand, pre)
	}
	cfgs, err := k.store.LoadProjects()
	if err != nil {
		t.Fatal(err)
	}
	if cfgs[p.ID].PreLaunchCommand != pre {
		t.Fatalf("persisted command = %q, want %q", cfgs[p.ID].PreLaunchCommand, pre)
	}
	rows, err = k.GalaxyList("")
	if err != nil || len(rows) != 1 || rows[0].PreLaunchCommand != pre {
		t.Fatalf("list after configure = %+v, %v", rows, err)
	}
	if _, err := k.GalaxyConfigure(ctx, "../escape", pre); err == nil {
		t.Fatal("GalaxyConfigure accepted an invalid project id")
	}
}

func TestGalaxyBackendConfigureKeepsOtherOverrides(t *testing.T) {
	k, _ := galaxyTestRuntime(t)
	rows, err := k.GalaxyList("")
	if err != nil || len(rows) != 1 {
		t.Fatalf("GalaxyList = %+v, %v", rows, err)
	}
	id := rows[0].ID
	cfgs, err := k.store.LoadProjects()
	if err != nil {
		t.Fatal(err)
	}
	cfg := cfgs[id]
	cfg.Notes = "keep me"
	cfgs[id] = cfg
	if err := k.store.SaveProjects(cfgs); err != nil {
		t.Fatal(err)
	}
	if _, err := k.GalaxyConfigure(context.Background(), id, "echo hi"); err != nil {
		t.Fatal(err)
	}
	cfgs, err = k.store.LoadProjects()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(cfgs[id].Notes, "keep me") {
		t.Fatalf("configure lost the notes override: %+v", cfgs[id])
	}
}

func TestGalaxyConfigurePatchModeAndPort(t *testing.T) {
	k, _ := galaxyTestRuntime(t)
	ctx := context.Background()
	rows, err := k.GalaxyList("webapp")
	if err != nil || len(rows) != 1 {
		t.Fatalf("GalaxyList = %+v, %v", rows, err)
	}
	id := rows[0].ID

	mode := "web"
	port := 5173
	got, err := k.GalaxyConfigurePatch(ctx, id, tool.GalaxyConfigPatch{Mode: &mode, Port: &port})
	if err != nil {
		t.Fatal(err)
	}
	if got.Mode != "web" || got.Port == nil || *got.Port != 5173 {
		t.Fatalf("patch view = %+v, want mode=web port=5173", got)
	}
	cfgs, _ := k.store.LoadProjects()
	if cfgs[id].Mode != "web" || cfgs[id].Port == nil || *cfgs[id].Port != 5173 {
		t.Fatalf("saved config = %+v", cfgs[id])
	}

	// A patch touching only preLaunchCommand must not clear mode/port.
	pre := "echo hi"
	if _, err := k.GalaxyConfigurePatch(ctx, id, tool.GalaxyConfigPatch{PreLaunchCommand: &pre}); err != nil {
		t.Fatal(err)
	}
	cfgs, _ = k.store.LoadProjects()
	if cfgs[id].Mode != "web" || cfgs[id].Port == nil || *cfgs[id].Port != 5173 || cfgs[id].PreLaunchCommand != pre {
		t.Fatalf("partial patch lost other fields: %+v", cfgs[id])
	}

	// Port 0 clears the override without disturbing mode.
	zero := 0
	if _, err := k.GalaxyConfigurePatch(ctx, id, tool.GalaxyConfigPatch{Port: &zero}); err != nil {
		t.Fatal(err)
	}
	cfgs, _ = k.store.LoadProjects()
	if cfgs[id].Port != nil || cfgs[id].Mode != "web" {
		t.Fatalf("port clear = %+v", cfgs[id])
	}
}

func TestGalaxyQuickCommands(t *testing.T) {
	k, _ := galaxyTestRuntime(t)
	if rows, err := k.GalaxyQuickCommands(); err != nil || len(rows) != 0 {
		t.Fatalf("empty quick commands = %+v, %v", rows, err)
	}
	port := 3300
	err := k.store.SaveQuickCommands(map[string][]console.QuickCommand{
		"/work/app": {{ID: "q1", Name: "启动", Steps: []console.QuickCommandStep{
			{ID: "s1", Command: "cd /work/app", TimeoutMs: 8000, OnTimeout: "stop"},
			{ID: "s2", Command: "npm run dev", WaitPort: &port, TimeoutMs: 8000, OnTimeout: "stop"},
		}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	rows, err := k.GalaxyQuickCommands()
	if err != nil || len(rows) != 1 {
		t.Fatalf("GalaxyQuickCommands = %+v, %v", rows, err)
	}
	if rows[0].ProjectRoot != "/work/app" || rows[0].Name != "启动" || len(rows[0].Steps) != 2 || rows[0].Steps[1] != "npm run dev" {
		t.Fatalf("unexpected quick command view: %+v", rows[0])
	}
}

func TestGalaxyListIncludesWorkspaceStars(t *testing.T) {
	k, root := galaxyTestRuntime(t)
	// A second directory that is a Reasonix workspace but not a console scan.
	ws := filepath.Join(root, "workspace-app")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "package.json"), []byte(`{"name":"workspace-app","scripts":{"dev":"vite"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "vite.config.ts"), []byte("export default {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := k.SaveWorkspaceRoots([]string{ws}); err != nil {
		t.Fatal(err)
	}

	rows, err := k.GalaxyList("workspace-app")
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, row := range rows {
		if row.Name == "workspace-app" {
			found = true
		}
	}
	if !found {
		t.Fatalf("GalaxyList did not include the workspace star: %+v", rows)
	}
	// An unfiltered list also has it (query matching stays uniform).
	all, err := k.GalaxyList("")
	if err != nil {
		t.Fatal(err)
	}
	if len(all) < 2 {
		t.Fatalf("GalaxyList all = %+v, want the console project and the workspace star", all)
	}
}

func TestGalaxyStopReceiptAndBadID(t *testing.T) {
	k, _ := galaxyTestRuntime(t)
	console.SetProcessRuntimeRoot(filepath.Join(k.store.Root(), "runtime"))
	// A stopped project with no process.json: stop is a no-op success and
	// still returns a receipt the model can report.
	rows, err := k.GalaxyList("webapp")
	if err != nil || len(rows) != 1 {
		t.Fatalf("GalaxyList = %+v, %v", rows, err)
	}
	r, err := k.GalaxyStop(context.Background(), rows[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if r.Action != "stop" || r.ID != rows[0].ID {
		t.Fatalf("stop receipt = %+v", r)
	}
	if _, err := k.GalaxyStop(context.Background(), "nope"); err == nil {
		t.Fatal("GalaxyStop accepted an unknown id")
	}
}
