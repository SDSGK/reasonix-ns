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
	return Project{
		ID:         id,
		Source:     SourceConsole,
		Group:      "Studio workspace",
		FolderID:   "custom",
		FolderPath: filepath.Dir(dir),
		Name:       filepath.Base(dir),
		Dir:        dir,
		Type:       detected.typ,
		Mode:       detected.mode,
		Runnable:   scanRunnable(detected.typ),
		Enabled:    true,
		App:        detected.app,
		Web:        detected.web,
		Legacy:     detected.legacy,
		Status:     Status{State: StateStopped},
	}, nil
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
