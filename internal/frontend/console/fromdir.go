package console

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// ProjectFromDir builds a runnable Project view from an arbitrary local
// directory. Studio's own "add project" produces workspaces rather than
// console entries, so the galaxy uses this to launch any workspace directory
// whose contents look like a runnable project.
func ProjectFromDir(dir string) (Project, error) {
	dir = strings.TrimSpace(dir)
	if dir == "" || !filepath.IsAbs(dir) {
		return Project{}, fmt.Errorf("console: project path must be absolute: %q", dir)
	}
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		return Project{}, fmt.Errorf("console: not a directory: %s", dir)
	}
	dir = filepath.Clean(dir)
	detected := scanDetect(dir)
	// The id must pass ValidateProjectID (no colons), so use a dash prefix.
	// Keep it stable across launches so process.json is found on recall too.
	id := "path-" + WorkspaceSlugForPath(dir)
	p := Project{
		ID:         id,
		Source:     SourceConsole,
		Group:      "Studio workspace",
		FolderID:   "custom",
		FolderPath: filepath.Dir(dir),
		Name:       filepath.Base(dir),
		Dir:        dir,
		Type:       detected.typ,
		Flavor:     detected.flavor,
		Mode:       detected.mode,
		Runnable:   scanRunnable(detected.typ),
		Enabled:    true,
		App:        detected.app,
		Web:        detected.web,
		Legacy:     detected.legacy,
		Status:     Status{State: StateStopped},
	}
	// A workspace star does not go through ScanProjects' scanApplyOverrides,
	// so it has to read its declared port here. Without this, a project that
	// was started from a terminal shows "port unassigned" in the galaxy even
	// though vite.config / application.properties already fixed the port.
	p.Port = scanDeclaredPort(&p)
	return p, nil
}

// ApplyProjectConfig overlays the overrides a person saved in the galaxy
// (pre-launch command, port, VM args, …) onto a workspace project. Workspace
// stars never go through ScanProjects, so without this their saved config —
// most importantly preLaunchCommand — is invisible at launch time. That is
// what makes `npm run dev` fail with "npm not found" when the person relies on
// nvm: the wrapper that sources nvm is never built because the command was
// never loaded.
//
// cfg must be one the caller actually found for this id. Passing a zero config
// would disable the project (cfg.Enabled's zero value is false), so callers
// that have no saved config leave the project untouched.
func ApplyProjectConfig(p *Project, cfg ProjectConfig, settings Settings) {
	scanApplyOverrides(p, cfg, settings, DefaultSettings(), nil)
}

// WorkspaceSlugForPath flattens a path into a safe id segment.
func WorkspaceSlugForPath(dir string) string {
	s := strings.NewReplacer("/", "-", "\\", "-", ":", "-").Replace(filepath.Clean(dir))
	s = strings.Trim(s, "-")
	if len(s) > 120 {
		s = s[:120]
	}
	return s
}
