// Package environment probes the local developer environment at startup and
// renders a small, stable model-facing summary.
package environment

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"reasonix/internal/base/fileutil"
	"reasonix/internal/base/proc"
	"reasonix/internal/base/secrets"
	"reasonix/internal/base/shellparse"
)

const ProbeTimeout = 2 * time.Second

const probeWaitDelay = time.Second

const probeCacheTTL = 5 * time.Minute

const maxRenderedTools = 24

// maxRenderedVersions caps the "other versions" list per runtime so a machine
// with many installs cannot bloat the cached prompt prefix.
const maxRenderedVersions = 8

var probeTimeout = ProbeTimeout

type probeCacheEntry struct {
	storedAt time.Time
	results  []ProbeResult
}

type probeInflight struct {
	done    chan struct{}
	results []ProbeResult
}

var (
	probeCacheMu       sync.Mutex
	probeCache         = map[string]probeCacheEntry{}
	probeInflightCalls = map[string]*probeInflight{}
	probeNow           = time.Now
)

type ProbeResult struct {
	Command string
	Binary  string
	Output  string
	Found   bool
	Error   string
	// Path is what Binary resolved to. Recorded so an answer taken for one
	// workspace can be re-checked against another's deny roots without
	// resolving again; nothing renders it.
	Path string
	// OtherVersions are additional versions of the same runtime found in
	// version-manager directories (nvm/pyenv/rbenv/…) that are not on PATH.
	// Sorted lexically so the rendered section stays byte-stable.
	OtherVersions []string
	// InstalledOffPath marks a runtime found only in a version-manager
	// directory — installed, but not resolvable from PATH. It changes the
	// "not found" wording so the model does not claim the user lacks it.
	InstalledOffPath bool
}

type ProbeOptions struct {
	Overrides map[string]string
	DenyRoots []string
	// ScanToolchains opts into version-manager discovery (nvm/pyenv/rbenv/…).
	// It is off by default so callers probing an arbitrary command list do not
	// surface unrelated host state; boot enables it for DefaultProbes.
	ScanToolchains bool
	// ExtraPaths are additional glob patterns scanned for version-managed
	// runtimes (in addition to the built-in nvm/pyenv/rbenv/… families).
	// They are host config, never model-visible text.
	ExtraPaths []string
	// SnapshotDir persists results across restarts (one snapshot per fingerprint).
	// A fresh snapshot is served without re-probing and a refresh merges transient
	// failures, keeping the cached prompt prefix byte-stable. Host state, never
	// model-visible, so it stays out of the fingerprint. Empty disables it.
	SnapshotDir string
	// Force skips snapshot/cache reads for a fresh observation but still writes
	// back under the same key, so a settings re-probe refreshes the next boot.
	// Not in the fingerprint — a read mode, not a new question.
	Force bool
}

func DefaultProbes() []string {
	return []string{
		"go version",
		"python3 --version",
		"python --version",
		"node --version",
		"npm --version",
		"pnpm --version",
		"yarn --version",
		"bun --version",
		"deno --version",
		"java -version",
		"ruby --version",
		"php --version",
		"dotnet --version",
		"rustc --version",
		"cargo --version",
		"git version",
		"make --version",
		"rg --version",
		"cmake --version",
		"gradle --version",
		"mvn --version",
		"zig version",
		"docker --version",
	}
}

func RunProbesWithOptions(ctx context.Context, commands []string, opts ProbeOptions) []ProbeResult {
	key := probeFingerprint(commands, opts)
	now := probeNow()
	snapshot, hasSnapshot := loadProbeSnapshot(opts.SnapshotDir, key)
	if !opts.Force {
		if hasSnapshot && now.Sub(snapshot.StoredAt) < probeSnapshotTTL && reusableHere(snapshot.Results, opts.DenyRoots) {
			return cloneProbeResults(snapshot.Results)
		}
		if results, ok := cachedProbeResults(key, now); ok && reusableHere(results, opts.DenyRoots) {
			return adoptSharedProbe(opts, key, snapshot, results, now)
		}
		if call, ok := beginProbe(key); ok {
			<-call.done
			if reusableHere(call.results, opts.DenyRoots) {
				return adoptSharedProbe(opts, key, snapshot, call.results, now)
			}
			// Someone else's answer ran something this workspace will not. Its own
			// run below is not shared back, so it neither reads nor writes the key.
			return runProbesUncached(ctx, commands, opts)
		}
	}
	results := runProbesUncached(ctx, commands, opts)
	if !opts.Force && hasSnapshot && reusableHere(snapshot.Results, opts.DenyRoots) {
		// Even an expired snapshot anchors the flap merge: transient failures
		// (timeout, nonzero exit) keep the previous successful observation so
		// a slow tool cannot rewrite the prompt prefix. A forced re-probe asks
		// for what is true now, so it keeps no answer from the old snapshot.
		results = mergeProbeSnapshot(snapshot.Results, results)
	}
	// Shared only when nothing was refused: a run that denied a binary
	// describes this workspace, not this machine.
	if denied(results) {
		releaseProbe(key, results)
		return results
	}
	saveProbeSnapshot(opts.SnapshotDir, key, results, now)
	finishProbe(key, results, probeNow())
	return cloneProbeResults(results)
}

// reusableHere reports whether an answer taken for one workspace holds for this
// one. It does not, when a path it resolved and ran sits inside a root this
// workspace refuses: that probe would not have run here, so its output is not
// this workspace's answer. A result recorded before Path existed cannot be
// checked and is therefore not reused.
func reusableHere(results []ProbeResult, denyRoots []string) bool {
	for _, r := range results {
		// A refusal belongs to the workspace that made it, and to no other.
		if r.Error == "not trusted" {
			return false
		}
	}
	if len(denyRoots) == 0 {
		return true
	}
	for _, r := range results {
		if !r.Found {
			continue
		}
		if r.Path == "" || blockedExecutable(r.Path, denyRoots) {
			return false
		}
	}
	return true
}

// denied reports whether any probe was refused, which is what makes an answer
// belong to one workspace rather than to the machine.
func denied(results []ProbeResult) bool {
	for _, r := range results {
		if r.Error == "not trusted" {
			return true
		}
	}
	return false
}

func runProbesUncached(ctx context.Context, commands []string, opts ProbeOptions) []ProbeResult {
	results := make([]ProbeResult, len(commands))
	var wg sync.WaitGroup
	for i, command := range commands {
		wg.Add(1)
		go func(i int, command string) {
			defer wg.Done()
			results[i] = runOne(ctx, command, opts)
		}(i, command)
	}
	wg.Wait()
	if opts.ScanToolchains {
		results = mergeToolchainVersions(ctx, results, opts)
	}
	sortResults(results)
	return results
}

func cachedProbeResults(key string, now time.Time) ([]ProbeResult, bool) {
	probeCacheMu.Lock()
	defer probeCacheMu.Unlock()
	entry, ok := probeCache[key]
	if !ok || now.Sub(entry.storedAt) >= probeCacheTTL {
		if ok {
			delete(probeCache, key)
		}
		return nil, false
	}
	return cloneProbeResults(entry.results), true
}

func beginProbe(key string) (*probeInflight, bool) {
	probeCacheMu.Lock()
	defer probeCacheMu.Unlock()
	if call, ok := probeInflightCalls[key]; ok {
		return call, true
	}
	probeInflightCalls[key] = &probeInflight{done: make(chan struct{})}
	return nil, false
}

// releaseProbe hands an answer to whoever is waiting on this key without
// recording it. The waiters check it against their own deny roots the way the
// caller did, so a result that describes one workspace unblocks them rather
// than becoming what the next one is told.
func releaseProbe(key string, results []ProbeResult) {
	probeCacheMu.Lock()
	defer probeCacheMu.Unlock()
	if call, ok := probeInflightCalls[key]; ok {
		call.results = cloneProbeResults(results)
		delete(probeInflightCalls, key)
		close(call.done)
	}
}

func finishProbe(key string, results []ProbeResult, now time.Time) {
	probeCacheMu.Lock()
	defer probeCacheMu.Unlock()
	cached := cloneProbeResults(results)
	probeCache[key] = probeCacheEntry{storedAt: now, results: cached}
	if call, ok := probeInflightCalls[key]; ok {
		call.results = cached
		delete(probeInflightCalls, key)
		close(call.done)
	}
}

func probeFingerprint(commands []string, opts ProbeOptions) string {
	var b strings.Builder
	// v2 adds the common-location fallback for GUI hosts with a clean PATH.
	b.WriteString("v2")
	for _, command := range commands {
		b.WriteByte('\x00')
		b.WriteString(strings.TrimSpace(command))
	}
	for _, name := range sortedMapKeys(opts.Overrides) {
		b.WriteByte('\x00')
		b.WriteString(name)
		b.WriteByte('=')
		b.WriteString(expandHome(opts.Overrides[name]))
	}
	// PATH, not the deny roots: PATH decides what a probe resolves to, and the
	// roots decide afterwards whether to run it. Keying on the roots gave each
	// workspace its own entry, against the one prompt.go asks for.
	b.WriteByte('\x00')
	b.WriteString("path=")
	b.WriteString(os.Getenv("PATH"))
	// Version-manager scanning changes the rendered answer, so it and its
	// extra paths must invalidate a cache entry produced without them.
	if opts.ScanToolchains {
		b.WriteByte('\x00')
		b.WriteString("toolchains=1")
	}
	for _, pattern := range opts.ExtraPaths {
		b.WriteByte('\x00')
		b.WriteString("extra=")
		b.WriteString(expandHome(strings.TrimSpace(pattern)))
	}
	return b.String()
}

func cloneProbeResults(results []ProbeResult) []ProbeResult {
	if results == nil {
		return nil
	}
	return append([]ProbeResult(nil), results...)
}

func runOne(ctx context.Context, command string, opts ProbeOptions) ProbeResult {
	probe, err := shellparse.ParseStaticCommand(command, shellparse.StaticCommandPolicy{AllowEnvAssignments: true, AllowStderrToStdout: true})
	if err != nil {
		return ProbeResult{Command: command, Binary: command, Error: "invalid command: " + err.Error()}
	}
	parts := probe.Argv
	if len(parts) == 0 {
		return ProbeResult{Command: command, Binary: command, Error: "empty command"}
	}
	res := ProbeResult{Command: command, Binary: parts[0]}
	var exe string
	if override := strings.TrimSpace(opts.Overrides[parts[0]]); override != "" {
		exe = expandHome(override)
		if !filepath.IsAbs(exe) {
			res.Error = "not trusted"
			return res
		}
		if !fileExecutable(exe) {
			res.Error = "not found"
			return res
		}
	} else {
		found, err := exec.LookPath(parts[0])
		if err != nil {
			// A GUI-launched host inherits a clean PATH with no nvm/homebrew
			// initialization, so LookPath misses tools that are installed in
			// the usual places. Try those before giving up.
			found = lookPathCommon(parts[0])
			if found == "" {
				res.Error = "not found"
				return res
			}
		}
		exe = found
	}
	res.Path = exe
	if blockedExecutable(exe, opts.DenyRoots) {
		res.Error = "not trusted"
		return res
	}
	cmdCtx, cancel := context.WithTimeout(ctx, probeTimeout)
	defer cancel()
	cmd := exec.CommandContext(cmdCtx, exe, parts[1:]...)
	// Always set the env explicitly: leaving cmd.Env nil would inherit the
	// full process environment and bypass [secrets] filter_subprocess_env for
	// probes that declare no extra variables of their own.
	cmd.Env = probeEnvWithToolPaths(secrets.ProcessEnv(), exe)
	cmd.Env = append(cmd.Env, probe.Env...)
	prepareProbeCommand(cmd)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	if probe.MergeStderr {
		cmd.Stderr = &stdout
	} else {
		cmd.Stderr = &stderr
	}
	err = cmd.Run()
	out := strings.TrimSpace(stdout.String())
	if out == "" {
		out = strings.TrimSpace(stderr.String())
	}
	if err != nil {
		if cmdCtx.Err() == context.DeadlineExceeded {
			res.Error = "timeout"
			return res
		}
		if out == "" {
			res.Error = "exit " + err.Error()
			return res
		}
		res.Error = firstLine(out)
		return res
	}
	res.Found = true
	res.Output = firstLine(out)
	return res
}

func prepareProbeCommand(cmd *exec.Cmd) {
	proc.HideWindow(cmd)
	proc.SetProcessGroupKill(cmd)
	cmd.Cancel = func() error {
		proc.KillTree(cmd)
		return nil
	}
	cmd.WaitDelay = probeWaitDelay
}

func sortResults(results []ProbeResult) {
	sort.Slice(results, func(i, j int) bool {
		if results[i].Found != results[j].Found {
			return results[i].Found
		}
		return results[i].Binary < results[j].Binary
	})
}

func firstLine(s string) string {
	s = strings.TrimSpace(s)
	if before, _, ok := strings.Cut(s, "\n"); ok {
		return strings.TrimRight(before, "\r")
	}
	return s
}

// renderOtherVersions appends the sorted, capped list of additional versions
// in a fixed shape. Input is already sorted by the scanner; capping keeps the
// cached prefix bounded on machines with many installs.
func renderOtherVersions(b *strings.Builder, versions []string) {
	if len(versions) == 0 {
		return
	}
	shown := limitStrings(versions, maxRenderedVersions)
	b.WriteString("; other versions: ")
	for i, v := range shown {
		if i > 0 {
			b.WriteString(", ")
		}
		b.WriteString(v)
	}
	if omitted := len(versions) - len(shown); omitted > 0 {
		fmt.Fprintf(b, "; ... %d more versions", omitted)
	}
}

// FormatSection renders the machine-wide facts only. The workspace's version
// control is deliberately absent: it varies per project while this section sits
// ahead of the whole prompt, so stating it here diverges the cached prefix
// between any two projects that disagree. It rides the turn block instead.
func FormatSection(results []ProbeResult, osName, shellPath string, overrides map[string]string) string {
	if len(results) == 0 && len(overrides) == 0 && osName == "" && shellPath == "" {
		return ""
	}
	results = append([]ProbeResult(nil), results...)
	sortResults(results)
	var b strings.Builder
	b.WriteString("## Environment\n\n")
	if osName == "" {
		osName = runtime.GOOS + "/" + runtime.GOARCH
	}
	b.WriteString("- OS: " + osName + "\n")
	if shellPath != "" {
		b.WriteString("- Shell used by the bash tool: " + redactHome(shellPath) + "\n")
	}
	if len(overrides) > 0 {
		b.WriteString("\nConfigured tools:\n")
		names := sortedMapKeys(overrides)
		for _, name := range limitStrings(names, maxRenderedTools) {
			fmt.Fprintf(&b, "- %s: %s\n", name, redactHome(overrides[name]))
		}
		if omitted := len(names) - maxRenderedTools; omitted > 0 {
			fmt.Fprintf(&b, "- ... %d more configured tools omitted\n", omitted)
		}
	}
	if len(results) > 0 {
		b.WriteString("\nDetected tools:\n")
		foundShown := 0
		foundTotal := 0
		for _, r := range results {
			if r.Found {
				foundTotal++
				if foundShown >= maxRenderedTools {
					continue
				}
				out := r.Output
				if out == "" {
					out = "available"
				}
				fmt.Fprintf(&b, "- %s: %s", r.Binary, out)
				renderOtherVersions(&b, r.OtherVersions)
				b.WriteByte('\n')
				foundShown++
			}
		}
		if omitted := foundTotal - foundShown; omitted > 0 {
			fmt.Fprintf(&b, "- ... %d more detected tools omitted\n", omitted)
		}
		b.WriteString("\nNot found or unavailable:\n")
		missingShown := 0
		missingTotal := 0
		for _, r := range results {
			if !r.Found {
				missingTotal++
				if missingShown >= maxRenderedTools {
					continue
				}
				reason := r.Error
				if reason == "" {
					reason = "not found"
				}
				fmt.Fprintf(&b, "- %s: %s", r.Binary, reason)
				if r.InstalledOffPath {
					b.WriteString(" (versions:")
					for i, v := range limitStrings(r.OtherVersions, maxRenderedVersions) {
						if i > 0 {
							b.WriteByte(',')
						}
						b.WriteByte(' ')
						b.WriteString(v)
					}
					b.WriteString("); configure PATH to use")
				}
				b.WriteByte('\n')
				missingShown++
			}
		}
		if omitted := missingTotal - missingShown; omitted > 0 {
			fmt.Fprintf(&b, "- ... %d more unavailable tools omitted\n", omitted)
		}
	}
	b.WriteString("\nUse detected tools when appropriate. Do not try unavailable tools unless the user installs or configures them.\n")
	return strings.TrimRight(b.String(), "\n")
}

func sortedMapKeys(m map[string]string) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		if strings.TrimSpace(k) != "" {
			keys = append(keys, k)
		}
	}
	slices.Sort(keys)
	return keys
}

func limitStrings(in []string, limit int) []string {
	if len(in) <= limit {
		return in
	}
	return in[:limit]
}

func redactHome(path string) string {
	path = expandHome(path)
	if path == "" {
		return ""
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return filepath.ToSlash(filepath.Clean(path))
	}
	clean := filepath.Clean(path)
	home = filepath.Clean(home)
	if clean == home {
		return "~"
	}
	if strings.HasPrefix(clean, home+string(filepath.Separator)) {
		return filepath.ToSlash("~" + strings.TrimPrefix(clean, home))
	}
	return filepath.ToSlash(clean)
}

func expandHome(path string) string {
	path = strings.TrimSpace(path)
	if path == "" || path == "~" || !strings.HasPrefix(path, "~/") {
		return path
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return path
	}
	return filepath.Join(home, strings.TrimPrefix(path, "~/"))
}

func fileExecutable(path string) bool {
	fi, err := os.Stat(path)
	return err == nil && !fi.IsDir()
}

// probeEnvWithToolPaths puts the probed binary's directory and node's directory
// on PATH for the child. Many node launchers (npm, pnpm, yarn) are scripts with
// a #!/usr/bin/env node header: resolving them to an absolute path is not
// enough when the host's PATH has no node.
func probeEnvWithToolPaths(env []string, exe string) []string {
	dirs := []string{}
	if dir := filepath.Dir(exe); dir != "" && dir != "." {
		dirs = append(dirs, dir)
	}
	if node := lookPathCommon("node"); node != "" {
		if dir := filepath.Dir(node); dir != "" && dir != "." {
			dirs = append(dirs, dir)
		}
	}
	if len(dirs) == 0 {
		return env
	}
	prefix := strings.Join(dirs, string(os.PathListSeparator))
	out := make([]string, 0, len(env)+1)
	done := false
	for _, item := range env {
		key, _, ok := strings.Cut(item, "=")
		if ok && strings.EqualFold(key, "PATH") {
			if !done {
				out = append(out, key+"="+prefix+string(os.PathListSeparator)+item[len(key)+1:])
				done = true
			}
			continue
		}
		out = append(out, item)
	}
	if !done {
		out = append(out, "PATH="+prefix)
	}
	return out
}

// lookPathCommon resolves a tool from the install locations a shell would have
// on PATH but a GUI-launched host does not: homebrew, /usr/local, ~/.bun, and
// the version managers' current bin. It is a fallback only — an explicit
// override and a real PATH hit always win.
func lookPathCommon(name string) string {
	if name == "" || strings.ContainsAny(name, `/\\`) {
		return ""
	}
	names := []string{name}
	if runtime.GOOS == "windows" {
		if filepath.Ext(name) == "" {
			names = []string{name + ".exe", name + ".cmd", name + ".bat", name}
		}
	}
	var dirs []string
	if runtime.GOOS != "windows" {
		home, _ := os.UserHomeDir()
		dirs = []string{
			"/opt/homebrew/bin", "/usr/local/bin", "/usr/bin",
			filepath.Join(home, ".bun", "bin"),
			filepath.Join(home, ".nvm", "versions", "node", "current", "bin"),
			filepath.Join(home, ".volta", "bin"),
		}
	}
	for _, dir := range dirs {
		for _, candidateName := range names {
			candidate := filepath.Join(dir, candidateName)
			if fi, err := os.Stat(candidate); err == nil && !fi.IsDir() && fi.Mode()&0o111 != 0 {
				return candidate
			}
		}
	}
	return ""
}

func blockedExecutable(path string, denyRoots []string) bool {
	abs, err := filepath.Abs(path)
	if err != nil {
		abs = filepath.Clean(path)
	}
	for _, root := range normalizedDenyRoots(denyRoots) {
		if fileutil.AtOrUnder(abs, root) {
			return true
		}
	}
	return false
}

func normalizedDenyRoots(roots []string) []string {
	out := make([]string, 0, len(roots))
	seen := map[string]bool{}
	for _, root := range roots {
		root = strings.TrimSpace(root)
		if root == "" {
			continue
		}
		root = expandHome(root)
		abs, err := filepath.Abs(root)
		if err != nil {
			abs = filepath.Clean(root)
		}
		abs = filepath.Clean(abs)
		if !seen[abs] {
			seen[abs] = true
			out = append(out, abs)
		}
	}
	slices.Sort(out)
	return out
}
