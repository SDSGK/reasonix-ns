package console

// process.go ports project-console's start/stop core: launch-mode dispatch,
// detached process hosting, fixed-port conflict checks and process-tree kill.
// All private symbols carry the "proc" prefix to avoid parallel-file clashes.

import (
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"reasonix/internal/base/fileutil"
)

const (
	procProcessFile           = "process.json"
	procLogFile               = "console.log"
	procCreateNewProcessGroup = 0x00000200 // Windows CREATE_NEW_PROCESS_GROUP
)

// StartResult is the JSON payload returned after a launch request.
type StartResult struct {
	OK        bool     `json:"ok"`
	PID       int      `json:"pid,omitempty"`
	Port      int      `json:"port,omitempty"`
	URL       string   `json:"url,omitempty"`
	StartedAt string   `json:"startedAt,omitempty"`
	Steps     []string `json:"steps,omitempty"`
}

type procProcessInfo struct {
	PID       int      `json:"pid"`
	Mode      string   `json:"mode,omitempty"`
	Port      int      `json:"port,omitempty"`
	StartedAt string   `json:"startedAt,omitempty"`
	Marker    string   `json:"marker,omitempty"`
	Cmd       string   `json:"cmd,omitempty"`
	Args      []string `json:"args,omitempty"`
}

type procLaunch struct {
	Cmd  string
	Args []string
	Dir  string
	Env  []string
}

var (
	procRuntimeMu   sync.Mutex
	procRuntimeByID = map[string]string{}
	procRuntimeRoot = ""
)

// SetProcessRuntimeRoot lets the main thread wire the console state root so
// StopProject (which has no dir parameter) can locate process.json.
func SetProcessRuntimeRoot(root string) {
	procRuntimeMu.Lock()
	procRuntimeRoot = strings.TrimSpace(root)
	procRuntimeMu.Unlock()
}

func procRememberRuntime(id, dir string) {
	if id == "" || dir == "" {
		return
	}
	procRuntimeMu.Lock()
	procRuntimeByID[id] = dir
	procRuntimeMu.Unlock()
}

func procRuntimeDirFor(p Project) string {
	procRuntimeMu.Lock()
	dir := procRuntimeByID[p.ID]
	root := procRuntimeRoot
	procRuntimeMu.Unlock()
	if dir != "" {
		return dir
	}
	if root != "" {
		return filepath.Join(root, runtimeDirName, filepath.FromSlash(p.ID))
	}
	return ""
}

// procTokenize splits a shell-ish argument string, honouring quotes; mirrors
// manager.js tokenize so vmArgs/programArgs behave identically.
func procTokenize(s string) []string {
	var out []string
	var cur strings.Builder
	var quote rune
	touched := false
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
			if touched || cur.Len() > 0 {
				out = append(out, cur.String())
			}
			cur.Reset()
			touched = false
			continue
		}
		cur.WriteRune(ch)
		touched = true
	}
	if touched || cur.Len() > 0 {
		out = append(out, cur.String())
	}
	return out
}

func procExeName(name string) string {
	if runtime.GOOS != "windows" || filepath.Ext(name) != "" {
		return name
	}
	return name + ".exe"
}

func procCmdName(name string) string {
	if runtime.GOOS != "windows" || filepath.Ext(name) != "" {
		return name
	}
	return name + ".cmd"
}

func procTomcatScript() string {
	if runtime.GOOS == "windows" {
		return "catalina.bat"
	}
	return "catalina.sh"
}

// envWithOverride sets a key in an os.Environ-style slice, replacing any
// existing (case-sensitive) entry so the caller's value always wins.
func envWithOverride(env []string, key, value string) []string {
	out := make([]string, 0, len(env)+1)
	replaced := false
	for _, item := range env {
		if k, _, ok := strings.Cut(item, "="); ok && k == key {
			out = append(out, key+"="+value)
			replaced = true
		} else {
			out = append(out, item)
		}
	}
	if !replaced {
		out = append(out, key+"="+value)
	}
	return out
}

// tomcatHTTPPortRE matches the stock server.xml HTTP connector opening tag.
var tomcatHTTPPortRE = regexp.MustCompile(`<Connector port="\d+" protocol="HTTP/1\.1"`)

// prepareTomcatBase gives a project its own catalina.base so the configured
// port takes effect: stock server.xml hard-codes 8080 and a bind failure still
// reports "started". Only conf/server.xml is copied with the port rewritten;
// runtime dirs link back to the real installation.
func prepareTomcatBase(tomcatHome, runtimeDir string, port int, projectDir, contextPath string) error {
	if tomcatHome == "" || port <= 0 {
		return nil
	}
	base := filepath.Join(runtimeDir, "tomcat-base")
	conf := filepath.Join(base, "conf")
	if err := os.MkdirAll(conf, 0o755); err != nil {
		return err
	}
	src := filepath.Join(tomcatHome, "conf", "server.xml")
	body, err := os.ReadFile(src)
	if err != nil {
		return fmt.Errorf("console tomcat: read server.xml: %w", err)
	}
	// Rewrite only the first HTTP connector's port. The stock file has
	// <Connector port="8080" protocol="HTTP/1.1" ...>; other connectors (AJP,
	// HTTPS) are left alone.
	xml := tomcatHTTPPortRE.ReplaceAllString(string(body), fmt.Sprintf(`<Connector port="%d" protocol="HTTP/1.1"`, port))
	if err := fileutil.AtomicWriteFile(filepath.Join(conf, "server.xml"), []byte(xml), configFilePerm); err != nil {
		return fmt.Errorf("console tomcat: write server.xml: %w", err)
	}
	// conf also needs web.xml, catalina.policy and logging.properties.
	for _, name := range []string{"web.xml", "catalina.policy", "logging.properties", "context.xml", "tomcat-users.xml"} {
		src := filepath.Join(tomcatHome, "conf", name)
		if _, err := os.Stat(src); err == nil {
			_ = os.Symlink(src, filepath.Join(conf, name))
		}
	}
	// Keep the binaries and libraries shared, but give each project its own
	// webapps so the project's war is actually deployed instead of only the
	// stock Tomcat ROOT/docs apps.
	for _, name := range []string{"bin", "lib", "temp", "work", "logs", "endorsed"} {
		src := filepath.Join(tomcatHome, name)
		if _, err := os.Stat(src); err == nil {
			_ = os.Symlink(src, filepath.Join(base, name))
		}
	}
	webapps := filepath.Join(base, "webapps")
	if err := os.MkdirAll(webapps, 0o755); err != nil {
		return err
	}
	// Point Tomcat at the project's build output. Prefer an exploded webapp
	// directory (faster to iterate) and fall back to the war file.
	name := strings.Trim(contextPath, "/")
	if name == "" || name == "ROOT" {
		name = "ROOT"
	}
	target := filepath.Join(webapps, name)
	if exploded := findTomcatWebapp(projectDir); exploded != "" {
		_ = os.Symlink(exploded, target)
	} else if war := findTomcatWar(projectDir); war != "" {
		_ = os.Symlink(war, target+".war")
	}
	return nil
}

// findTomcatWar returns the freshest war in a Maven project's target dir.
func findTomcatWar(projectDir string) string {
	matches, _ := filepath.Glob(filepath.Join(projectDir, "target", "*.war"))
	var best string
	var bestMod time.Time
	for _, m := range matches {
		if strings.HasSuffix(m, ".war.original") {
			continue
		}
		if st, err := os.Stat(m); err == nil && st.ModTime().After(bestMod) {
			best, bestMod = m, st.ModTime()
		}
	}
	return best
}

// findTomcatWebapp returns an exploded webapp directory in target/ (e.g.
// target/zhjg-1.0) that contains WEB-INF, so edits are picked up without a
// rebuild.
func findTomcatWebapp(projectDir string) string {
	matches, _ := filepath.Glob(filepath.Join(projectDir, "target", "*"))
	for _, m := range matches {
		st, err := os.Stat(m)
		if err == nil && st.IsDir() {
			if _, err := os.Stat(filepath.Join(m, "WEB-INF")); err == nil {
				return m
			}
		}
	}
	return ""
}

func procJDKHome(p Project, settings Settings) string {
	if p.JDKHome != "" {
		return p.JDKHome
	}
	if p.JDK != "" && settings.JDKs[p.JDK] != "" {
		return settings.JDKs[p.JDK]
	}
	return settings.JDKs[settings.DefaultJDK]
}

// procBootArtifact finds a jar/war under target/ deterministically.
func procBootArtifact(p Project) string {
	matches, _ := filepath.Glob(filepath.Join(p.Dir, "target", "*"))
	sort.Strings(matches)
	for _, m := range matches {
		low := strings.ToLower(filepath.Base(m))
		if !strings.HasSuffix(low, ".jar") && !strings.HasSuffix(low, ".war") {
			continue
		}
		if strings.Contains(low, "sources") || strings.Contains(low, "javadoc") || strings.Contains(low, "original-") {
			continue
		}
		return m
	}
	return ""
}

// procShellQuoteSingle quotes one argument for POSIX sh: wrap in single quotes
// and replace each embedded quote with the standard '"'"' sequence.
func procShellQuoteSingle(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'"'"'`) + "'"
}

// procWrapPreLaunch folds a pre-launch script and the service command into one
// shell so `nvm use 18` / `conda activate …` affect the service: a separate
// process would lose its PATH changes. On Unix `exec` replaces the shell so
// process.json records the real service PID; Windows has no exec and uses `&&`.
func procWrapPreLaunch(l procLaunch, script string) procLaunch {
	script = strings.TrimSpace(script)
	if script == "" || l.Cmd == "" {
		return l
	}
	parts := make([]string, 0, len(l.Args)+1)
	parts = append(parts, procShellQuoteSingle(l.Cmd))
	for _, a := range l.Args {
		parts = append(parts, procShellQuoteSingle(a))
	}
	run := strings.Join(parts, " ")
	if runtime.GOOS == "windows" {
		// cmd is the shell itself, not a .cmd shim on PATH: use cmd.exe.
		l.Cmd = "cmd.exe"
		l.Args = []string{"/c", script + " && " + run}
		return l
	}
	// bash, not sh: nvm is a bash function and conda needs `source`, both of
	// which are the reason a person adds a pre-launch command in the first place.
	l.Cmd = "bash"
	l.Args = []string{"-c", script + "\nexec " + run}
	return l
}

// procBuildLaunchArgs is the pure command constructor; it starts nothing and
// mutates nothing, so every launch mode can be asserted in tests.
func procBuildLaunchArgs(p Project, settings Settings) procLaunch {
	port := 0
	if p.Port != nil {
		port = *p.Port
	}
	l := procLaunch{Dir: p.Dir}
	jdk := procJDKHome(p, settings)
	switch p.Mode {
	case ModeBoot:
		java := procExeName("java")
		if jdk != "" {
			java = filepath.Join(jdk, "bin", procExeName("java"))
		}
		vm := p.VMArgs
		if vm == "" {
			vm = settings.DefaultVMArgs
		}
		args := procTokenize(vm)
		args = append(args, "-jar", procBootArtifact(p))
		args = append(args, procTokenize(p.ProgramArgs)...)
		l.Cmd, l.Args = java, args
	case ModeTomcat, ModeWebRoot:
		// A GUI host has a clean PATH with no bin/catalina.sh. Resolve the
		// installation from settings, then a system/scan probe, before falling
		// back to the bare script name.
		home := strings.TrimSpace(settings.TomcatHome)
		if home == "" {
			home = findPlatformTomcatHome()
		}
		cat := procTomcatScript()
		if home != "" {
			cat = filepath.Join(home, "bin", procTomcatScript())
		}
		l.Cmd, l.Args = cat, []string{"run"}
	case ModeWeb:
		// A GUI host has a clean PATH with no nvm, so a bare runner name fails.
		// Resolve the project's package manager (from its lock file) the way the
		// build path does: NodeHome, PATH, then common install locations.
		manager := "npm"
		if p.Web != nil && p.Web.PackageManager != "" {
			manager = p.Web.PackageManager
		}
		bin := procCmdName(manager)
		if resolved, err := buildToolBin(manager, settings); err == nil {
			bin = resolved
		}
		dev := "dev"
		if p.Web != nil && p.Web.DevScript != "" {
			dev = p.Web.DevScript
		}
		args := []string{"run", dev}
		if port > 0 {
			// yarn passes script args directly; the others need a -- separator.
			if manager != "yarn" {
				args = append(args, "--")
			}
			args = append(args, "--port", strconv.Itoa(port), "--strictPort")
		}
		l.Cmd, l.Args = bin, args
	default:
		return procLaunch{}
	}
	l.Env = procBuildEnv(p, settings)
	return procWrapPreLaunch(l, p.PreLaunchCommand)
}

// procBuildEnv starts from os.Environ and applies toolchain overrides.
func procBuildEnv(p Project, settings Settings) []string {
	overrides := map[string]string{}
	var prepend []string
	addPrepend := func(dir string) {
		if dir == "" {
			return
		}
		if slices.Contains(prepend, dir) {
			return
		}
		prepend = append(prepend, dir)
	}
	jdk := procJDKHome(p, settings)
	switch p.Mode {
	case ModeBoot:
		if jdk != "" {
			overrides["JAVA_HOME"] = jdk
			addPrepend(filepath.Join(jdk, "bin"))
		}
	case ModeTomcat, ModeWebRoot:
		if settings.TomcatHome != "" {
			overrides["CATALINA_HOME"] = settings.TomcatHome
		}
		if jdk != "" {
			overrides["JAVA_HOME"] = jdk
			addPrepend(filepath.Join(jdk, "bin"))
		}
	case ModeWeb:
		if settings.NodeHome != "" {
			addPrepend(filepath.Join(settings.NodeHome, "bin"))
		} else {
			// Node launchers are scripts with a #!/usr/bin/env node header: an
			// absolute runner is not enough when node lives in another dir
			// (homebrew pnpm, /usr/local node). Prepend both directories.
			manager := "npm"
			if p.Web != nil && p.Web.PackageManager != "" {
				manager = p.Web.PackageManager
			}
			if bin, err := buildToolBin(manager, settings); err == nil {
				addPrepend(filepath.Dir(bin))
			}
			if node, err := buildNodeBin(settings); err == nil {
				addPrepend(filepath.Dir(node))
			}
		}
	}
	prefix := strings.Join(prepend, string(os.PathListSeparator))
	env := []string{}
	for _, e := range os.Environ() {
		key := e
		if before, _, ok := strings.Cut(e, "="); ok {
			key = before
		}
		if _, dup := overrides[key]; dup {
			continue
		}
		if strings.EqualFold(key, "PATH") && prefix != "" {
			value := ""
			if _, after, ok := strings.Cut(e, "="); ok {
				value = after
			}
			env = append(env, key+"="+prefix+string(os.PathListSeparator)+value)
			continue
		}
		env = append(env, e)
	}
	if prefix != "" && !procEnvHasPath(env) {
		env = append(env, "PATH="+prefix)
	}
	keys := make([]string, 0, len(overrides))
	for k := range overrides {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		env = append(env, k+"="+overrides[k])
	}
	return env
}

func procEnvHasPath(env []string) bool {
	for _, e := range env {
		if strings.HasPrefix(e, "PATH=") || strings.HasPrefix(e, "Path=") || strings.HasPrefix(e, "path=") {
			return true
		}
	}
	return false
}

func procProcessPath(dir string) string { return filepath.Join(dir, procProcessFile) }

func procWriteProcess(dir string, info procProcessInfo) error {
	if err := os.MkdirAll(dir, configDirPerm); err != nil {
		return fmt.Errorf("console: create runtime dir: %w", err)
	}
	body, err := marshalIndent(info)
	if err != nil {
		return fmt.Errorf("console: encode process.json: %w", err)
	}
	return fileutil.AtomicWriteFile(procProcessPath(dir), body, configFilePerm)
}

func procReadProcess(dir string) (*procProcessInfo, error) {
	var info procProcessInfo
	if err := readJSONIfExists(procProcessPath(dir), &info); err != nil {
		return nil, err
	}
	if info.PID <= 0 {
		return nil, nil
	}
	return &info, nil
}

func procRemoveProcess(dir string) error {
	err := os.Remove(procProcessPath(dir))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

func procSortedIDs(set map[int]bool) []int {
	out := make([]int, 0, len(set))
	for id := range set {
		out = append(out, id)
	}
	sort.Ints(out)
	return out
}

// procParseNetstatListening extracts listening PIDs for a port from
// `netstat -ano`. Pure so the Windows path is testable anywhere.
func procParseNetstatListening(out string, port int) []int {
	set := map[int]bool{}
	if port < 1 || port > 65535 {
		return nil
	}
	for line := range strings.SplitSeq(out, "\n") {
		f := strings.Fields(line)
		if len(f) < 5 || !strings.EqualFold(f[0], "TCP") || !strings.EqualFold(f[3], "LISTENING") {
			continue
		}
		i := strings.LastIndexByte(f[1], ':')
		if i < 0 {
			continue
		}
		n, err := strconv.Atoi(f[1][i+1:])
		if err != nil || n != port {
			continue
		}
		if pid, err := strconv.Atoi(f[len(f)-1]); err == nil && pid > 0 {
			set[pid] = true
		}
	}
	return procSortedIDs(set)
}

func procParseLSOF(out string) []int {
	set := map[int]bool{}
	for line := range strings.SplitSeq(out, "\n") {
		if pid, err := strconv.Atoi(strings.TrimSpace(line)); err == nil && pid > 0 {
			set[pid] = true
		}
	}
	return procSortedIDs(set)
}

// PortOwners returns the PIDs listening on a TCP port, using lsof on Unix and
// netstat on Windows. An empty slice means the port is free.
func PortOwners(port int) ([]int, error) {
	if port < 1 || port > 65535 {
		return nil, fmt.Errorf("console: port out of range: %d", port)
	}
	if runtime.GOOS == "windows" {
		out, err := exec.Command("netstat", "-ano").Output()
		if err != nil {
			return nil, fmt.Errorf("console: netstat: %w", err)
		}
		return procParseNetstatListening(string(out), port), nil
	}
	out, err := exec.Command("lsof", "-nP", "-iTCP:"+strconv.Itoa(port), "-sTCP:LISTEN", "-t").Output()
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return []int{}, nil // exit 1 = no matches = free port
		}
		return nil, fmt.Errorf("console: lsof: %w", err)
	}
	return procParseLSOF(string(out)), nil
}

// Ping reports whether a TCP port accepts a connection on loopback. A refused
// connection is a normal false rather than an error.
func Ping(port int) (bool, error) {
	if port < 1 || port > 65535 {
		return false, fmt.Errorf("console: port out of range: %d", port)
	}
	for _, host := range []string{"127.0.0.1", "::1"} {
		conn, err := net.DialTimeout("tcp", net.JoinHostPort(host, strconv.Itoa(port)), 800*time.Millisecond)
		if err == nil {
			_ = conn.Close()
			return true, nil
		}
	}
	return false, nil
}

func procWaitPortFree(port int, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	for {
		if owners, err := PortOwners(port); err == nil && len(owners) == 0 {
			return true
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(200 * time.Millisecond)
	}
}

func procAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	if runtime.GOOS == "windows" {
		out, err := exec.Command("tasklist", "/FI", fmt.Sprintf("PID eq %d", pid), "/NH").Output()
		return err == nil && strings.Contains(string(out), strconv.Itoa(pid))
	}
	return exec.Command("kill", "-0", strconv.Itoa(pid)).Run() == nil
}

// procSignalUnix sends a signal to pid; a negative pid targets a process group.
func procSignalUnix(pid int, name string) error {
	return exec.Command("kill", "-"+name, strconv.Itoa(pid)).Run()
}

func procChildren(pid int) []int {
	if runtime.GOOS == "windows" || pid <= 0 {
		return nil
	}
	out, err := exec.Command("ps", "-o", "pid=", "-ppid", strconv.Itoa(pid)).Output()
	if err != nil {
		return nil
	}
	return procParseLSOF(string(out))
}

func procDescendants(pid, depth int) []int {
	if depth > 16 || pid <= 0 {
		return nil
	}
	var out []int
	for _, child := range procChildren(pid) {
		out = append(out, procDescendants(child, depth+1)...)
		out = append(out, child)
	}
	return out
}

// procKillTree terminates a process and all descendants. Detached launches use
// setsid, so a negative pid signals the whole process group; an explicit child
// pass covers descendants that left the group. Windows uses taskkill /T.
func procKillTree(pid int, force bool) error {
	if pid <= 0 {
		return fmt.Errorf("console: invalid pid %d", pid)
	}
	if runtime.GOOS == "windows" {
		args := []string{"/PID", strconv.Itoa(pid), "/T"}
		if force {
			args = append(args, "/F")
		}
		out, err := exec.Command("taskkill", args...).CombinedOutput()
		if err != nil && !procAlive(pid) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("console: taskkill: %w (%s)", err, strings.TrimSpace(string(out)))
		}
		return nil
	}
	name := "TERM"
	if force {
		name = "KILL"
	}
	_ = procSignalUnix(-pid, name) // process group
	for _, child := range procDescendants(pid, 0) {
		_ = procSignalUnix(child, name)
	}
	_ = procSignalUnix(pid, name)
	return nil
}

// procKillStep is one phase of termination: graceful (force=false) or forced
// (force=true). Injecting it keeps the two-phase ordering testable.
type procKillStep func(force bool) error

func procStopProcess(pid int, timeout time.Duration) error {
	if pid <= 0 {
		return nil
	}
	return procStopSequence(
		func(force bool) error { return procKillTree(pid, force) },
		func() bool { return !procAlive(pid) },
		func() bool {
			// Waiting on the process group is Unix-only: kill -0 -pgid has no
			// meaning on Windows. There the forced taskkill /T /F is the only
			// reliable end for an npm → node → vite child chain.
			if runtime.GOOS == "windows" {
				return false
			}
			// The leader (npm) may have exited while its children (vite) still
			// live in the group; wait for the whole group to drain.
			deadline := time.Now().Add(timeout)
			for time.Now().Before(deadline) {
				if groupDead(pid) {
					return true
				}
				time.Sleep(100 * time.Millisecond)
			}
			return false
		},
	)
}

// procStopSequence runs a graceful stop then a forced one. A failed graceful
// step must NEVER abort the sequence: Windows refuses a non-forced taskkill /T
// while any child is alive ("only forcefully terminate with /F"), which is
// exactly the chain a dev server leaves behind. Returning early there is the
// bug that made recall fail with "taskkill: exit status 128".
func procStopSequence(kill procKillStep, gone func() bool, drained func() bool) error {
	if err := kill(false); err == nil && drained() {
		return nil
	}
	// Forced pass. If the process is already gone the target is met.
	forceErr := kill(true)
	if forceErr != nil && gone() {
		return nil
	}
	return forceErr
}

// groupDead reports whether no live process remains in the process group.
// A group with no members after the leader exited is considered dead.
func groupDead(pgid int) bool {
	if pgid <= 0 {
		return true
	}
	// kill -0 on a negative pid probes the whole process group.
	return exec.Command("kill", "-0", strconv.Itoa(-pgid)).Run() != nil
}

// procSysProcAttr builds SysProcAttr by field name via reflection so this file
// compiles on both platforms without per-OS files.
func procSysProcAttr() *syscall.SysProcAttr {
	attr := &syscall.SysProcAttr{}
	v := reflect.ValueOf(attr).Elem()
	if runtime.GOOS == "windows" {
		f := v.FieldByName("CreationFlags")
		if f.IsValid() && f.CanSet() && f.Kind() == reflect.Uint32 {
			f.SetUint(procCreateNewProcessGroup)
		}
	} else {
		f := v.FieldByName("Setsid")
		if f.IsValid() && f.CanSet() && f.Kind() == reflect.Bool {
			f.SetBool(true)
		}
	}
	return attr
}

func procSpawnDetached(l procLaunch, dir string) (*exec.Cmd, error) {
	if err := os.MkdirAll(dir, configDirPerm); err != nil {
		return nil, fmt.Errorf("console: create runtime dir: %w", err)
	}
	logPath := filepath.Join(dir, procLogFile)
	f, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, configFilePerm)
	if err != nil {
		return nil, fmt.Errorf("console: open console log: %w", err)
	}
	cmd := exec.Command(l.Cmd, l.Args...)
	cmd.Dir = l.Dir
	cmd.Env = l.Env
	cmd.Stdout, cmd.Stderr = f, f
	cmd.SysProcAttr = procSysProcAttr()
	if err := cmd.Start(); err != nil {
		_ = f.Close()
		return nil, err
	}
	_ = f.Close() // child inherited the descriptor
	return cmd, nil
}

// StartProject launches p in a detached process. If p.Port is set it is a
// fixed port: an existing owner is an error and the port is never rewritten.
func StartProject(p Project, settings Settings, runtimeDir string) (StartResult, error) {
	res := StartResult{}
	if p.Mode == "" {
		return res, errors.New("console: project has no run mode")
	}
	launch := procBuildLaunchArgs(p, settings)
	if launch.Cmd == "" {
		return res, fmt.Errorf("console: unsupported mode %q", p.Mode)
	}
	if runtimeDir == "" {
		runtimeDir = procRuntimeDirFor(p)
	}
	if runtimeDir == "" {
		return res, errors.New("console: empty runtime dir; call SetProcessRuntimeRoot first")
	}
	port := 0
	if p.Port != nil {
		port = *p.Port
	}
	// Tomcat's stock 8080 connector is often bound and a bind failure still
	// reports success, so point it at a per-project base with the port set.
	if (p.Mode == ModeTomcat || p.Mode == ModeWebRoot) && port > 0 {
		home := strings.TrimSpace(settings.TomcatHome)
		if home == "" {
			home = findPlatformTomcatHome()
		}
		if err := prepareTomcatBase(home, runtimeDir, port, p.Dir, p.ContextPath); err != nil {
			return res, fmt.Errorf("console: prepare tomcat base: %w", err)
		}
		base := filepath.Join(runtimeDir, "tomcat-base")
		launch.Env = envWithOverride(launch.Env, "CATALINA_BASE", base)
	}
	if port > 0 {
		owners, err := PortOwners(port)
		if err != nil {
			return res, err
		}
		if len(owners) > 0 {
			return res, fmt.Errorf("console: port %d already in use by pid(s) %v", port, owners)
		}
	}
	if info, err := procReadProcess(runtimeDir); err == nil && info != nil && procAlive(info.PID) {
		return res, fmt.Errorf("console: project already running (pid %d)", info.PID)
	}
	cmd, err := procSpawnDetached(launch, runtimeDir)
	if err != nil {
		return res, fmt.Errorf("console: start: %w", err)
	}
	started := nowRFC3339()
	info := procProcessInfo{PID: cmd.Process.Pid, Mode: string(p.Mode), Port: port, StartedAt: started, Cmd: launch.Cmd, Args: launch.Args}
	if err := procWriteProcess(runtimeDir, info); err != nil {
		_ = procKillTree(info.PID, true)
		return res, fmt.Errorf("console: save process.json: %w", err)
	}
	procRememberRuntime(p.ID, runtimeDir)
	res = StartResult{OK: true, PID: info.PID, Port: port, StartedAt: started, Steps: []string{"launch " + launch.Cmd}}
	if port > 0 {
		path := p.ContextPath
		if path != "" && !strings.HasPrefix(path, "/") {
			path = "/" + path
		}
		res.URL = "http://127.0.0.1:" + strconv.Itoa(port) + path
	}
	return res, nil
}

// StopProject reads process.json and kills the recorded process tree. It never
// kills an unmanaged process occupying the port.
func StopProject(p Project, settings Settings) error {
	dir := procRuntimeDirFor(p)
	if dir == "" {
		return errors.New("console: unknown runtime dir; call SetProcessRuntimeRoot first")
	}
	info, err := procReadProcess(dir)
	if err != nil {
		return err
	}
	if info == nil {
		return nil
	}
	timeout := time.Duration(settings.StopTimeoutMs) * time.Millisecond
	if timeout <= 0 {
		timeout = 20 * time.Second
	}
	if err := procStopProcess(info.PID, timeout); err != nil {
		return fmt.Errorf("console: stop pid %d: %w", info.PID, err)
	}
	if info.Port > 0 {
		_ = procWaitPortFree(info.Port, 3*time.Second)
	}
	return procRemoveProcess(dir)
}
