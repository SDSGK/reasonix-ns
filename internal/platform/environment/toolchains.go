package environment

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

// toolchainFamily describes one runtime family whose versions may live in a
// version-manager directory that PATH never includes until `use` is sourced.
// Scanning is filesystem-only plus the binary's own --version: no shell init,
// no installer, no project code — a candidate is run through runOne, so the
// same denyRoots, timeout and subprocess-env filter apply as to PATH probes.
type toolchainFamily struct {
	binary string   // ProbeResult.Binary this family attaches its versions to
	names  []string // candidate executable names inside a discovered bin dir
	arg    string   // version flag passed to the candidate
	dirs   []string // glob patterns (possibly ~/…) of directories holding a binary
}

func defaultToolchainFamilies() []toolchainFamily {
	return []toolchainFamily{
		{binary: "node", names: []string{"node"}, arg: "--version", dirs: []string{
			"~/.nvm/versions/node/*/bin",
			"~/.volta/tools/image/node/*/bin",
			"~/.local/share/fnm/node-versions/*/installation/bin",
			"~/.asdf/installs/nodejs/*/bin",
		}},
		{binary: "python3", names: []string{"python3", "python"}, arg: "--version", dirs: []string{
			"~/.pyenv/versions/*/bin",
			"~/.asdf/installs/python/*/bin",
		}},
		{binary: "ruby", names: []string{"ruby"}, arg: "--version", dirs: []string{
			"~/.rbenv/versions/*/bin",
			"~/.asdf/installs/ruby/*/bin",
			"~/.sdkman/candidates/ruby/*/bin",
		}},
		{binary: "java", names: []string{"java"}, arg: "-version", dirs: []string{
			"~/Library/Java/JavaVirtualMachines/*/Contents/Home/bin",
			"/usr/lib/jvm/*/bin",
		}},
		{binary: "go", names: []string{"go"}, arg: "version", dirs: []string{
			"~/sdk/go*/bin",
		}},
	}
}

type versionCandidate struct {
	binary string // family this candidate attaches to
	name   string // executable name inside the bin directory
	exe    string // absolute path to the candidate
	arg    string // version argument
}

// collectToolchainCandidates expands the family patterns and any configured
// extra paths into concrete executable paths. Extra paths apply to every
// family, so a user can point at a custom install directory without code.
func collectToolchainCandidates(families []toolchainFamily, extraPaths []string) []versionCandidate {
	var out []versionCandidate
	seen := map[string]bool{}
	add := func(f toolchainFamily, dir string) {
		for _, name := range f.names {
			exe := filepath.Join(dir, name)
			if seen[exe] {
				continue
			}
			seen[exe] = true
			out = append(out, versionCandidate{binary: f.binary, name: name, exe: exe, arg: f.arg})
		}
	}
	for _, f := range families {
		patterns := append([]string(nil), f.dirs...)
		patterns = append(patterns, extraPaths...)
		for _, pattern := range patterns {
			for _, dir := range globDirs(pattern) {
				add(f, dir)
			}
		}
	}
	return out
}

func globDirs(pattern string) []string {
	expanded := expandHome(strings.TrimSpace(pattern))
	if expanded == "" {
		return nil
	}
	matches, err := filepath.Glob(expanded)
	if err != nil {
		return nil
	}
	var dirs []string
	for _, match := range matches {
		if info, err := os.Stat(match); err == nil && info.IsDir() {
			dirs = append(dirs, match)
		}
	}
	return dirs
}

// Swappable in tests: absolute patterns like /usr/lib/jvm/*/bin ignore HOME,
// so a CI image with a JDK would leak into a fixture's expected results.
var toolchainFamilies = defaultToolchainFamilies

// scanToolchainVersions collects each family's installed versions. Results
// are deduplicated and sorted so the rendered section stays byte-stable.

func scanToolchainVersions(ctx context.Context, opts ProbeOptions) map[string][]string {
	out := map[string][]string{}
	candidates := collectToolchainCandidates(toolchainFamilies(), opts.ExtraPaths)
	if len(candidates) == 0 {
		return out
	}
	var (
		mu sync.Mutex
		wg sync.WaitGroup
	)
	for _, candidate := range candidates {
		wg.Add(1)
		go func(c versionCandidate) {
			defer wg.Done()
			// runOne resolves via Overrides; an absolute path that is not
			// executable or sits under denyRoots is refused before execution.
			r := runOne(ctx, c.name+" "+c.arg, ProbeOptions{
				Overrides: map[string]string{c.name: c.exe},
				DenyRoots: opts.DenyRoots,
			})
			if !r.Found || r.Output == "" {
				return
			}
			mu.Lock()
			out[c.binary] = append(out[c.binary], r.Output)
			mu.Unlock()
		}(candidate)
	}
	wg.Wait()
	for family, versions := range out {
		slices.Sort(versions)
		out[family] = slices.Compact(versions)
	}
	return out
}

// mergeToolchainVersions attaches version-manager discoveries to the PATH
// probe results. For a family present on PATH, the discovered versions become
// OtherVersions (excluding the PATH one). For a family absent from PATH, a
// synthetic not-found result is added with InstalledOffPath set, so the model
// is told it is installed but needs configuration rather than "not installed".
func mergeToolchainVersions(ctx context.Context, results []ProbeResult, opts ProbeOptions) []ProbeResult {
	discovered := scanToolchainVersions(ctx, opts)
	if len(discovered) == 0 {
		return results
	}
	// Index the PATH results by binary name.
	byBinary := make(map[string]int, len(results))
	for i := range results {
		byBinary[results[i].Binary] = i
	}
	for family, versions := range discovered {
		if idx, ok := byBinary[family]; ok {
			r := &results[idx]
			primary := strings.TrimSpace(r.Output)
			others := make([]string, 0, len(versions))
			for _, v := range versions {
				if r.Found && v == primary {
					continue
				}
				others = append(others, v)
			}
			slices.Sort(others)
			r.OtherVersions = others
			continue
		}
		// Family not probed on PATH at all: surface it as installed-off-PATH.
		results = append(results, ProbeResult{
			Binary:           family,
			Error:            "installed but not on PATH",
			OtherVersions:    versions,
			InstalledOffPath: true,
		})
	}
	return results
}
