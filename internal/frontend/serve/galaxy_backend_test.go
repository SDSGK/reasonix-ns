package serve

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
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
