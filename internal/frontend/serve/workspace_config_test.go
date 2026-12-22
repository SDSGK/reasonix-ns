package serve

import (
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/frontend/console"
)

// A workspace star launched from the galaxy must carry the pre-launch command
// the person saved in its detail page. Without it, `npm run dev` runs with the
// bare system PATH and fails with "npm not found" when npm lives under nvm.
func TestWorkspaceProjectLoadsPreLaunchCommand(t *testing.T) {
	home := testenv.TempDir(t)
	store, err := console.NewStore(filepath.Join(home, "console"))
	if err != nil {
		t.Fatal(err)
	}
	rt := &kernelConsoleRuntime{store: store, root: store.Root()}

	projDir := filepath.Join(home, "yzt-ui")
	if err := os.MkdirAll(projDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(projDir, "package.json"), []byte(`{"name":"yzt-ui","scripts":{"dev":"vite"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(projDir, "vite.config.ts"), []byte(`export default { server: { port: 3810 } }`), 0o644); err != nil {
		t.Fatal(err)
	}

	id := "path-" + console.WorkspaceSlugForPath(projDir)
	const preLaunch = "source ~/.nvm/nvm.sh && nvm use 20"
	cfgs := console.ProjectConfigs{
		id: {Enabled: true, PreLaunchCommand: preLaunch},
	}
	if err := store.SaveProjects(cfgs); err != nil {
		t.Fatal(err)
	}
	settings, err := store.LoadSettings()
	if err != nil {
		t.Fatal(err)
	}

	p, err := rt.workspaceProject(projDir, settings)
	if err != nil {
		t.Fatal(err)
	}
	if p.PreLaunchCommand != preLaunch {
		t.Fatalf("preLaunchCommand = %q, want %q", p.PreLaunchCommand, preLaunch)
	}
	if p.Port == nil || *p.Port != 3810 {
		t.Fatalf("port = %v, want 3810", p.Port)
	}
}

// With no saved config the project must stay enabled and keep its declared
// port — a zero ProjectConfig would otherwise disable it via cfg.Enabled.
func TestWorkspaceProjectWithoutConfig(t *testing.T) {
	home := testenv.TempDir(t)
	store, err := console.NewStore(filepath.Join(home, "console"))
	if err != nil {
		t.Fatal(err)
	}
	rt := &kernelConsoleRuntime{store: store, root: store.Root()}

	projDir := filepath.Join(home, "bare-ui")
	if err := os.MkdirAll(projDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(projDir, "package.json"), []byte(`{"name":"bare-ui","scripts":{"dev":"vite"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(projDir, "vite.config.ts"), []byte(`export default { server: { port: 5173 } }`), 0o644); err != nil {
		t.Fatal(err)
	}

	settings, err := store.LoadSettings()
	if err != nil {
		t.Fatal(err)
	}
	p, err := rt.workspaceProject(projDir, settings)
	if err != nil {
		t.Fatal(err)
	}
	if !p.Enabled {
		t.Fatal("workspace project without config is disabled")
	}
	if p.Port == nil || *p.Port != 5173 {
		t.Fatalf("port = %v, want 5173", p.Port)
	}
}
