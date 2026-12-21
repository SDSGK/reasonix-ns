// Package console's build.go ports project-console's compile side: Maven
// quick/full builds, Vite (npm run <script>) builds, and the legacy javac
// WebRoot build. Source freshness and build cancellation round out the port.
//
// Every private symbol carries the "build" prefix so it cannot collide with
// files written in parallel (process.go, telemetry.go, platform.go).
package console

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"

	"reasonix/internal/base/fileutil"
)

const (
	buildStatusFile    = "build-status.json"
	buildPIDFile       = "build.pid"
	buildDefaultScript = "build" // manager.js:293 — README says build:dev, code wins
)

// BuildOptions selects the compile mode. Goals overrides the project's
// BuildArgs; Clean keeps "clean" in the goals; Quick drops it.
type BuildOptions struct {
	Clean bool
	Goals string
	Quick bool
}

// BuildResult describes the command that was launched. The caller (job layer)
// owns completion tracking; this function returns once the child is detached.
type BuildResult struct {
	OK        bool     `json:"ok"`
	Cmd       string   `json:"cmd"`
	Args      []string `json:"args"`
	StartedAt string   `json:"startedAt"`
}

// buildStateRecord mirrors manager.js's build-status.json payload.
type buildStateRecord struct {
	StartedAt     string `json:"startedAt,omitempty"`
	FinishedAt    string `json:"finishedAt,omitempty"`
	Success       bool   `json:"success"`
	ExitCode      *int   `json:"exitCode,omitempty"`
	Signal        string `json:"signal,omitempty"`
	LastSuccessAt string `json:"lastSuccessAt,omitempty"`
	Error         string `json:"error,omitempty"`
}

// buildPlan is the immutable result of a build-mode dispatch.
type buildPlan struct {
	Cmd       string
	Args      []string
	Dir       string
	Env       []string
	StartedAt string
}

// buildTokenize splits a shell-ish argument string, honouring single and
// double quotes. It mirrors manager.js tokenize (manager.js:60-87).
func buildTokenize(s string) []string {
	var out []string
	var cur strings.Builder
	var quote rune
	touched := false
	flush := func() {
		if touched || cur.Len() > 0 {
			out = append(out, cur.String())
			cur.Reset()
			touched = false
		}
	}
	for _, ch := range s {
		if quote != 0 {
			if ch == quote {
				quote = 0
			} else {
				cur.WriteRune(ch)
			}
			continue
		}
		if ch == '\'' || ch == '"' {
			quote = ch
			touched = true
			continue
		}
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' {
			flush()
			continue
		}
		cur.WriteRune(ch)
		touched = true
	}
	flush()
	return out
}

// buildMavenArgs builds the Maven argument list. goalsText is tokenized like
// manager.js; Quick (or a non-Clean call) removes "clean", and a goal list
// reduced to nothing falls back to "package". ModuleRel is p.Rel for an
// aggregate project (Project has no moduleRel field in wire.go).
func buildMavenArgs(goalsText string, clean, quick bool, moduleRel string) []string {
	args := []string{"-B"}
	if moduleRel != "" {
		args = append(args, "-pl", moduleRel, "-am")
	}
	tokens := buildTokenize(goalsText)
	keepClean := clean && !quick
	goals := make([]string, 0, len(tokens))
	for _, tok := range tokens {
		if !keepClean && strings.EqualFold(tok, "clean") {
			continue
		}
		goals = append(goals, tok)
	}
	if len(goals) == 0 && len(tokens) > 0 {
		goals = append(goals, "package")
	}
	return append(args, goals...)
}

// buildExeName applies the Windows executable suffix (platform.js:18).
func buildExeName(name string) string {
	if runtime.GOOS != "windows" {
		return name
	}
	lower := strings.ToLower(name)
	if strings.HasSuffix(lower, ".exe") || strings.HasSuffix(lower, ".cmd") ||
		strings.HasSuffix(lower, ".bat") || strings.HasSuffix(lower, ".com") {
		return name
	}
	return name + ".exe"
}

// buildCmdName applies the Windows .cmd suffix used by mvn/npm launchers.
func buildCmdName(name string) string {
	if runtime.GOOS != "windows" {
		return name
	}
	lower := strings.ToLower(name)
	if strings.HasSuffix(lower, ".exe") || strings.HasSuffix(lower, ".cmd") ||
		strings.HasSuffix(lower, ".bat") || strings.HasSuffix(lower, ".com") {
		return name
	}
	return name + ".cmd"
}

// buildNpmBin resolves npm from settings.NodeHome first, then PATH. NodeHome
// follows project-console semantics: a bin directory containing npm/npm.cmd.
func buildNpmBin(settings Settings) (string, error) {
	name := buildCmdName("npm")
	var candidates []string
	if home := strings.TrimSpace(settings.NodeHome); home != "" {
		candidates = append(candidates, filepath.Join(home, name), filepath.Join(home, "bin", name))
	}
	for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
		if dir != "" {
			candidates = append(candidates, filepath.Join(dir, name))
		}
	}
	if runtime.GOOS != "windows" {
		candidates = append(candidates, "/opt/homebrew/bin/npm", "/usr/local/bin/npm", "/usr/bin/npm")
	} else if exe, err := os.Executable(); err == nil {
		candidates = append(candidates, filepath.Join(filepath.Dir(exe), name))
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate, nil
		}
	}
	return "", errors.New("console build: npm not found; set nodeHome to the directory containing npm")
}

// buildScriptName resolves the npm script name: per-project override, then
// scanned web metadata, then manager.js's actual default ("build").
func buildScriptName(p Project) string {
	if s := strings.TrimSpace(p.BuildScript); s != "" {
		return s
	}
	if p.Web != nil {
		if s := strings.TrimSpace(p.Web.BuildScript); s != "" {
			return s
		}
	}
	return buildDefaultScript
}

// buildDepsNeeded reports whether npm install is required: no node_modules,
// or any supported lock file newer than the node_modules directory.
func buildDepsNeeded(p Project) bool {
	modDir := filepath.Join(p.Dir, "node_modules")
	info, err := os.Stat(modDir)
	if err != nil || !info.IsDir() {
		return true
	}
	entries, err := os.ReadDir(modDir)
	if err != nil || len(entries) == 0 {
		return true
	}
	for _, lock := range []string{"package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock"} {
		if lockInfo, err := os.Stat(filepath.Join(p.Dir, lock)); err == nil && lockInfo.ModTime().After(info.ModTime()) {
			return true
		}
	}
	return false
}

// buildGoals resolves the goals text for a Maven build.
func buildGoals(p Project, settings Settings, opts BuildOptions) string {
	goals := strings.TrimSpace(opts.Goals)
	if goals == "" {
		goals = strings.TrimSpace(p.BuildArgs)
	}
	if goals == "" {
		goals = settings.DefaultBuildArgs
	}
	if goals == "" {
		goals = defaultBuildArgs
	}
	return goals
}

// buildPomPath finds the project's pom.xml (at the root or under src).
func buildPomPath(p Project) string {
	for _, rel := range []string{"pom.xml", filepath.Join("src", "pom.xml")} {
		path := filepath.Join(p.Dir, rel)
		if info, err := os.Stat(path); err == nil && !info.IsDir() {
			return path
		}
	}
	return ""
}

// buildJavaHome resolves the JDK home: project override, settings default,
// then the JAVA_HOME environment variable.
func buildJavaHome(p Project, settings Settings) string {
	if home := strings.TrimSpace(p.JDKHome); home != "" {
		return home
	}
	key := strings.TrimSpace(p.JDK)
	if key == "" {
		key = settings.DefaultJDK
	}
	if home := settings.JDKs[key]; strings.TrimSpace(home) != "" {
		return home
	}
	return os.Getenv("JAVA_HOME")
}

// buildEnv prepends the JDK bin directory and exports JAVA_HOME exactly once.
func buildEnv(javaHome string) []string {
	env := os.Environ()
	if javaHome == "" {
		return env
	}
	bin := filepath.Join(javaHome, "bin")
	foundJavaHome, foundPath := false, false
	for i, item := range env {
		if strings.HasPrefix(item, "JAVA_HOME=") {
			env[i] = "JAVA_HOME=" + javaHome
			foundJavaHome = true
		} else if strings.HasPrefix(item, "PATH=") || strings.HasPrefix(item, "Path=") {
			rest := strings.TrimPrefix(strings.TrimPrefix(item, "PATH="), "Path=")
			env[i] = "PATH=" + bin + string(os.PathListSeparator) + rest
			foundPath = true
		}
	}
	if !foundJavaHome {
		env = append(env, "JAVA_HOME="+javaHome)
	}
	if !foundPath {
		env = append(env, "PATH="+bin)
	}
	return env
}

// buildCollectJava walks sourceDir recursively for .java files, skipping
// dot-directories. The result is sorted for reproducible argument files.
func buildCollectJava(sourceDir string) ([]string, error) {
	var sources []string
	err := filepath.WalkDir(sourceDir, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if path != sourceDir && strings.HasPrefix(d.Name(), ".") {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.HasSuffix(d.Name(), ".java") {
			sources = append(sources, path)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Strings(sources)
	return sources, nil
}

// buildLegacyPlan constructs the javac plan for a WebRoot project. The
// classpath follows manager.js: WEB-INF/lib/*, WEB-INF/classes, servlet-api.jar
// and jsp-api.jar, joined with the platform path separator.
func buildLegacyPlan(p Project, settings Settings, runtimeDir string) (buildPlan, error) {
	if p.Legacy == nil {
		return buildPlan{}, errors.New("console build: WebRoot project has no legacy metadata")
	}
	sourceDir := p.Legacy.SourceDir
	if sourceDir == "" {
		return buildPlan{}, errors.New("console build: no Java source directory")
	}
	javaHome := buildJavaHome(p, settings)
	if javaHome == "" {
		return buildPlan{}, errors.New("console build: JDK is not configured")
	}
	javac := filepath.Join(javaHome, "bin", buildExeName("javac"))
	if info, err := os.Stat(javac); err != nil || info.IsDir() {
		return buildPlan{}, errors.New("console build: javac not found at " + javac)
	}
	sources, err := buildCollectJava(sourceDir)
	if err != nil {
		return buildPlan{}, fmt.Errorf("console build: walk sources: %w", err)
	}
	if len(sources) == 0 {
		return buildPlan{}, errors.New("console build: no .java files under " + sourceDir)
	}
	webRoot := p.Legacy.WebRoot
	classesDir := filepath.Join(webRoot, "WEB-INF", "classes")
	if err := os.MkdirAll(classesDir, 0o755); err != nil {
		return buildPlan{}, fmt.Errorf("console build: create classes dir: %w", err)
	}
	argFile := filepath.Join(runtimeDir, "legacy-sources.txt")
	var body strings.Builder
	for _, source := range sources {
		body.WriteString(source)
		body.WriteByte('\n')
	}
	if err := fileutil.AtomicWriteFile(argFile, []byte(body.String()), configFilePerm); err != nil {
		return buildPlan{}, fmt.Errorf("console build: write javac argfile: %w", err)
	}
	classpath := strings.Join([]string{
		filepath.Join(webRoot, "WEB-INF", "lib", "*"),
		classesDir,
		filepath.Join(settings.TomcatHome, "lib", "servlet-api.jar"),
		filepath.Join(settings.TomcatHome, "lib", "jsp-api.jar"),
	}, string(os.PathListSeparator))
	args := []string{"-encoding", "UTF-8", "-nowarn", "-d", classesDir, "-cp", classpath, "@" + argFile}
	return buildPlan{Cmd: javac, Args: args, Dir: p.Dir, Env: buildEnv(javaHome), StartedAt: nowRFC3339()}, nil
}

// buildMakePlan dispatches by project type/legacy metadata and constructs the
// full command plan without spawning anything (except a needed npm install).
func buildMakePlan(p Project, settings Settings, opts BuildOptions, runtimeDir string) (buildPlan, error) {
	if p.Type == TypeWeb || (p.Web != nil && p.Legacy == nil) {
		npm, err := buildNpmBin(settings)
		if err != nil {
			return buildPlan{}, err
		}
		if buildDepsNeeded(p) {
			if err := buildRun(npm, []string{"install"}, p.Dir, nil, runtimeDir); err != nil {
				return buildPlan{}, err
			}
		}
		script := buildScriptName(p)
		return buildPlan{Cmd: npm, Args: []string{"run", script}, Dir: p.Dir, Env: buildEnv(""), StartedAt: nowRFC3339()}, nil
	}
	if p.Type == TypeWebRoot || p.Legacy != nil {
		return buildLegacyPlan(p, settings, runtimeDir)
	}
	mavenHome := strings.TrimSpace(settings.MavenHome)
	if mavenHome == "" {
		mavenHome = FindMavenHome()
	}
	if mavenHome == "" {
		return buildPlan{}, errors.New("console build: Maven is not configured; set mavenHome in settings")
	}
	pom := buildPomPath(p)
	if pom == "" {
		return buildPlan{}, errors.New("console build: no pom.xml found")
	}
	moduleRel := ""
	if p.Type == TypeAggregate {
		moduleRel = p.Rel // Project has no moduleRel field; p.Rel is the best proxy.
	}
	args := buildMavenArgs(buildGoals(p, settings, opts), opts.Clean, opts.Quick, moduleRel)
	// Upstream buildCommand emits "-B -f <pom>" ahead of the goals.
	if len(args) >= 1 && args[0] == "-B" {
		args = append([]string{"-B", "-f", pom}, args[1:]...)
	} else {
		args = append([]string{"-f", pom}, args...)
	}
	return buildPlan{
		Cmd:       filepath.Join(mavenHome, "bin", buildCmdName("mvn")),
		Args:      args,
		Dir:       filepath.Dir(pom),
		Env:       buildEnv(buildJavaHome(p, settings)),
		StartedAt: nowRFC3339(),
	}, nil
}

// buildRun launches a detached child, redirecting stdout/stderr to
// <runtimeDir>/build.log, and writes build.pid for later cancellation.
func buildRun(cmd string, args []string, dir string, env []string, runtimeDir string) error {
	if runtimeDir == "" {
		return errors.New("console build: empty runtime directory")
	}
	if err := os.MkdirAll(runtimeDir, 0o700); err != nil {
		return fmt.Errorf("console build: create runtime dir: %w", err)
	}
	logPath := filepath.Join(runtimeDir, "build.log")
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, configFilePerm)
	if err != nil {
		return fmt.Errorf("console build: open build log: %w", err)
	}
	defer logFile.Close()
	if _, err := logFile.WriteString(fmt.Sprintf("=== [%s] %s %v\n", nowRFC3339(), cmd, args)); err != nil {
		return fmt.Errorf("console build: write build log: %w", err)
	}
	proc := exec.Command(cmd, args...)
	proc.Dir = dir
	proc.Env = env
	proc.Stdout = logFile
	proc.Stderr = logFile
	proc.SysProcAttr = procSysProcAttr()
	if err := proc.Start(); err != nil {
		return fmt.Errorf("console build: start %s: %w", cmd, err)
	}
	if err := fileutil.AtomicWriteFile(filepath.Join(runtimeDir, buildPIDFile),
		[]byte(strconv.Itoa(proc.Process.Pid)+"\n"), configFilePerm); err != nil {
		return fmt.Errorf("console build: write build.pid: %w", err)
	}
	if err := proc.Process.Release(); err != nil {
		return fmt.Errorf("console build: release process: %w", err)
	}
	return nil
}

// buildRuntimeDir derives the runtime directory using the same convention as
// process.go: the remembered per-project dir, or <root>/runtime/<id>.
func buildRuntimeDir(p Project) (string, error) {
	dir := procRuntimeDirFor(p)
	if dir == "" {
		return "", errors.New("console build: runtime directory is not configured; call SetProcessRuntimeRoot first")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("console build: create runtime dir: %w", err)
	}
	return dir, nil
}

// BuildProject launches a compile for p. The child process is detached; the
// job layer records its completion in <runtimeDir>/build-status.json.
func BuildProject(p Project, settings Settings, opts BuildOptions) (BuildResult, error) {
	runtimeDir, err := buildRuntimeDir(p)
	if err != nil {
		return BuildResult{}, err
	}
	plan, err := buildMakePlan(p, settings, opts, runtimeDir)
	if err != nil {
		return BuildResult{}, err
	}
	if err := buildRun(plan.Cmd, plan.Args, plan.Dir, plan.Env, runtimeDir); err != nil {
		return BuildResult{}, err
	}
	return BuildResult{OK: true, Cmd: plan.Cmd, Args: plan.Args, StartedAt: plan.StartedAt}, nil
}

// buildSourceNewest returns the newest mtime among source roots. Java builds
// watch <dir>/src plus pom.xml; WebRoot builds watch sourceDir and confDir.
func buildSourceNewest(p Project) (time.Time, bool) {
	var roots []string
	if p.Type == TypeWebRoot || p.Legacy != nil {
		if p.Legacy != nil {
			if p.Legacy.SourceDir != "" {
				roots = append(roots, p.Legacy.SourceDir)
			}
			if p.Legacy.ConfDir != "" {
				roots = append(roots, p.Legacy.ConfDir)
			}
		}
	} else if p.Type != TypeWeb {
		roots = append(roots, filepath.Join(p.Dir, "src"))
		if pom := buildPomPath(p); pom != "" {
			roots = append(roots, pom)
		}
	}
	var newest time.Time
	found := false
	for _, root := range roots {
		_ = filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
			if err != nil {
				return nil // unreadable roots are ignored
			}
			if d.IsDir() && path != root && strings.HasPrefix(d.Name(), ".") {
				return filepath.SkipDir
			}
			info, err := d.Info()
			if err != nil {
				return nil
			}
			if info.ModTime().After(newest) {
				newest = info.ModTime()
				found = true
			}
			return nil
		})
	}
	return newest, found
}

// SourcesStale reports whether any source is newer than the last successful
// build recorded in <runtimeDir>/build-status.json. No record means stale.
func SourcesStale(p Project, runtimeDir string) bool {
	if runtimeDir == "" {
		return true
	}
	newest, found := buildSourceNewest(p)
	if !found {
		return false
	}
	body, err := os.ReadFile(filepath.Join(runtimeDir, buildStatusFile))
	if err != nil {
		return true
	}
	var record buildStateRecord
	if err := json.Unmarshal(body, &record); err != nil {
		return true
	}
	stamp := record.LastSuccessAt
	if stamp == "" && record.Success {
		stamp = record.FinishedAt
	}
	if stamp == "" {
		return true
	}
	builtAt, err := time.Parse(time.RFC3339, stamp)
	if err != nil {
		return true
	}
	return newest.After(builtAt)
}

// CancelBuild kills the tree recorded in <runtimeDir>/build.pid. On Windows
// it uses taskkill /PID /T /F; on Unix it kills the process group first and
// falls back to the single PID.
func CancelBuild(p Project, runtimeDir string) error {
	if runtimeDir == "" {
		return errors.New("console build: empty runtime directory")
	}
	body, err := os.ReadFile(filepath.Join(runtimeDir, buildPIDFile))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("console build: read build.pid: %w", err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(body)))
	if err != nil || pid <= 0 {
		return fmt.Errorf("console build: invalid build.pid %q", strings.TrimSpace(string(body)))
	}
	if runtime.GOOS == "windows" {
		cmd := exec.Command("taskkill", "/PID", strconv.Itoa(pid), "/T", "/F")
		if out, err := cmd.CombinedOutput(); err != nil {
			return fmt.Errorf("console build: taskkill pid %d: %w: %s", pid, err, strings.TrimSpace(string(out)))
		}
		return nil
	}
	if err := procKillTree(pid, true); err != nil {
		return fmt.Errorf("console build: kill pid %d: %w", pid, err)
	}
	return nil
}
