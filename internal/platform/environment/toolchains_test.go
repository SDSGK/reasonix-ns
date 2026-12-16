//go:build !windows

// These fixtures plant shell-script tools under nvm/pyenv-style directories.
// The built-in family patterns are POSIX paths (~/... and /usr/lib/jvm/...),
// so the discovery contract they assert does not apply on Windows.
package environment

import (
	"context"
	"os"
	"path/filepath"
	"reasonix/internal/base/testenv"
	"strings"
	"testing"
	"time"
)

// fakeToolchainHome isolates HOME so the built-in nvm/pyenv family patterns
// resolve under a temp dir and never discover this machine's real installs.
// Absolute family patterns (/usr/lib/jvm/*/bin on Linux CI images) cannot be
// isolated by HOME, so the built-in table is narrowed to HOME-relative dirs;
// ExtraPaths still point the family scanner at controlled fake binaries.
func fakeToolchainHome(t *testing.T) string {
	t.Helper()
	home := testenv.TempDir(t)
	t.Setenv("HOME", home)
	previous := toolchainFamilies
	toolchainFamilies = func() []toolchainFamily {
		var onlyHome []toolchainFamily
		for _, family := range previous() {
			copy := family
			copy.dirs = nil
			for _, dir := range family.dirs {
				if strings.HasPrefix(dir, "~/") {
					copy.dirs = append(copy.dirs, dir)
				}
			}
			if len(copy.dirs) > 0 {
				onlyHome = append(onlyHome, copy)
			}
		}
		return onlyHome
	}
	t.Cleanup(func() { toolchainFamilies = previous })
	return home
}

// writeVersionTool lays down <dir>/<name> that prints version when run as
// `<name> --version`, reusing the POSIX/POSIX-compatible probe tool writer.
func writeVersionTool(t *testing.T, dir, name, version string) string {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", dir, err)
	}
	path := filepath.Join(dir, name)
	writeProbeTool(t, path, version)
	return path
}

func TestScanToolchainsFindsEveryInstalledVersion(t *testing.T) {
	fakeToolchainHome(t)
	resetProbeCacheForTest(t, time.Now())
	root := testenv.TempDir(t)
	pattern := filepath.Join(root, "*", "bin")
	// Two versions in distinct nvm-like directories.
	writeVersionTool(t, filepath.Join(root, "v16.19.1", "bin"), "node", "v16.19.1")
	writeVersionTool(t, filepath.Join(root, "v12.22.1", "bin"), "node", "v12.22.1")
	// A PATH primary using --version, different from both discovered versions.
	primary := writeVersionTool(t, filepath.Join(root, "primary"), "node", "v22.11.0")

	results := RunProbesWithOptions(context.Background(), []string{"node --version"}, ProbeOptions{
		Overrides:      map[string]string{"node": primary},
		ScanToolchains: true,
		ExtraPaths:     []string{pattern},
	})

	if len(results) != 1 {
		t.Fatalf("results = %+v, want 1 PATH result", results)
	}
	r := results[0]
	if !r.Found || r.Output != "v22.11.0" {
		t.Fatalf("primary = %+v, want found v22.11.0", r)
	}
	want := []string{"v12.22.1", "v16.19.1"}
	if strings.Join(r.OtherVersions, ",") != strings.Join(want, ",") {
		t.Fatalf("OtherVersions = %v, want %v", r.OtherVersions, want)
	}
}

func TestScanToolchainsOffPathFamilyGetsInstalledWording(t *testing.T) {
	fakeToolchainHome(t)
	resetProbeCacheForTest(t, time.Now())
	root := testenv.TempDir(t)
	pattern := filepath.Join(root, "*", "bin")
	// java is discovered in a version-manager dir but never probed on PATH.
	writeVersionTool(t, filepath.Join(root, "zulu17", "bin"), "java", "openjdk 17.0.9")

	results := RunProbesWithOptions(context.Background(), []string{"node --version"}, ProbeOptions{
		ScanToolchains: true,
		ExtraPaths:     []string{pattern},
	})

	var java *ProbeResult
	for i := range results {
		if results[i].Binary == "java" {
			java = &results[i]
		}
	}
	if java == nil {
		t.Fatalf("java not surfaced in results: %+v", results)
	}
	if java.Found || !java.InstalledOffPath {
		t.Fatalf("java = %+v, want not-found + InstalledOffPath", java)
	}
	section := FormatSection(results, "test/os", "", nil)
	if !strings.Contains(section, "java: installed but not on PATH (versions: openjdk 17.0.9); configure PATH to use") {
		t.Fatalf("section missing installed-off-PATH wording:\n%s", section)
	}
	if strings.Contains(section, "java: not found") {
		t.Fatalf("section still claims java not found:\n%s", section)
	}
}

func TestScanToolchainsRespectsDenyRoots(t *testing.T) {
	fakeToolchainHome(t)
	resetProbeCacheForTest(t, time.Now())
	root := testenv.TempDir(t)
	deniedDir := filepath.Join(root, "denied", "bin")
	pattern := filepath.Join(root, "*", "bin")
	writeVersionTool(t, deniedDir, "node", "v9.9.9")

	results := RunProbesWithOptions(context.Background(), []string{"node --version"}, ProbeOptions{
		ScanToolchains: true,
		ExtraPaths:     []string{pattern},
		DenyRoots:      []string{deniedDir},
	})
	for _, r := range results {
		if len(r.OtherVersions) > 0 || r.InstalledOffPath {
			t.Fatalf("denied tool leaked into results: %+v", r)
		}
	}
}

func TestScanToolchainsIsOptIn(t *testing.T) {
	fakeToolchainHome(t)
	resetProbeCacheForTest(t, time.Now())
	root := testenv.TempDir(t)
	pattern := filepath.Join(root, "*", "bin")
	writeVersionTool(t, filepath.Join(root, "v16", "bin"), "node", "v16")

	// Without ScanToolchains, ExtraPaths alone must not surface the install.
	results := RunProbesWithOptions(context.Background(), []string{"node --version"}, ProbeOptions{
		ExtraPaths: []string{pattern},
	})
	for _, r := range results {
		if len(r.OtherVersions) > 0 || r.InstalledOffPath {
			t.Fatalf("scan ran without opt-in: %+v", r)
		}
	}
}

func TestFormatSectionRendersOtherVersionsCapped(t *testing.T) {
	versions := []string{"v1", "v2", "v3", "v4", "v5", "v6", "v7", "v8", "v9", "v10"}
	section := FormatSection([]ProbeResult{{
		Binary:        "node",
		Found:         true,
		Output:        "v0",
		OtherVersions: versions,
	}}, "test/os", "", nil)
	if !strings.Contains(section, "- node: v0; other versions: v1, v2, v3, v4, v5, v6, v7, v8; ... 2 more versions") {
		t.Fatalf("section missing capped multi-version line:\n%s", section)
	}
}
