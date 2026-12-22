package console

import (
	"encoding/json"
	"path/filepath"
	"strings"
)

// scanDetectPackageManager picks the runner a Node project expects. The
// package.json "packageManager" field wins when present; otherwise the lock
// file decides. npm is the fallback for projects with no lock file.
func scanDetectPackageManager(dir string) string {
	pkgPath := filepath.Join(dir, "package.json")
	if body := scanReadText(pkgPath); body != "" {
		var pkg struct {
			PackageManager string `json:"packageManager"`
		}
		if json.Unmarshal([]byte(body), &pkg) == nil {
			name := strings.ToLower(strings.TrimSpace(pkg.PackageManager))
			if i := strings.IndexAny(name, "@ \t"); i > 0 {
				name = name[:i]
			}
			switch name {
			case "npm", "pnpm", "bun", "yarn", "cnpm":
				return name
			}
		}
	}
	for _, candidate := range []struct {
		file string
		name string
	}{
		{"bun.lockb", "bun"}, {"bun.lock", "bun"},
		{"pnpm-lock.yaml", "pnpm"},
		{"yarn.lock", "yarn"},
		{"package-lock.json", "npm"},
		{"npm-shrinkwrap.json", "npm"},
	} {
		if scanIsFile(filepath.Join(dir, candidate.file)) {
			return candidate.name
		}
	}
	return "npm"
}
