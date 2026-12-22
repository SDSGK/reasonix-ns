package console

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"

	"reasonix/internal/base/fileutil"
)

const (
	teleSampleTimeout = 3 * time.Second
	teleHeapTimeout   = 2500 * time.Millisecond
	teleMaxLogFiles   = 40
	teleLogTailBytes  = 1024 * 1024
	teleSyncFilePerm  = 0o644
	teleDebounce      = 120 * time.Millisecond
	telePollInterval  = 1 * time.Second
)

var (
	teleLogNamePattern   = regexp.MustCompile(`(?i)\.(log|out)$`)
	teleLogConfigPattern = regexp.MustCompile(`(?i)^(logback|log4j2?)[^/]*\.(xml|properties)$`)
	teleLogPathPattern   = regexp.MustCompile(`[A-Za-z]:[\\/][^\s"'<>:]*[\\/]logs\b|/[^\s"'<>:]*[\\/]logs\b`)
)

// LogSource is one selectable log file for the log viewer; the first two
// entries of a project are always the managed console and build logs.
type LogSource struct {
	ID      string `json:"id"`
	Label   string `json:"label"`
	Path    string `json:"path"`
	Managed bool   `json:"managed"`
	Dir     string `json:"dir,omitempty"`
	Size    int64  `json:"size,omitempty"`
	Mtime   string `json:"mtime,omitempty"`
}

type telePSParseResult struct {
	CPUPercent float64
	RSSMb      float64
	Threads    int
	UptimeSec  int64
}

type teleCIMSample struct {
	PID       int     `json:"pid"`
	RSSBytes  float64 `json:"rss"`
	CPUSec    float64 `json:"cpuSec"`
	UptimeSec float64 `json:"uptimeSec"`
	Threads   int     `json:"threads"`
}

type teleStaticMapping struct {
	Name        string
	SourceRoot  string
	TargetRoots []string
	Exclude     []string
}

// teleClock parses ps elapsed time: mm:ss.cc, h:mm:ss or d-hh:mm:ss.
func teleClock(value string) (int64, bool) {
	value = strings.TrimSpace(value)
	if value == "" {
		return 0, false
	}
	days := int64(0)
	if idx := strings.IndexByte(value, '-'); idx > 0 {
		d, err := strconv.ParseInt(value[:idx], 10, 64)
		if err != nil || d < 0 {
			return 0, false
		}
		days, value = d, value[idx+1:]
	}
	parts := strings.Split(value, ":")
	if len(parts) == 0 || len(parts) > 3 {
		return 0, false
	}
	seconds := int64(0)
	for _, part := range parts {
		n, err := strconv.ParseFloat(strings.TrimSpace(part), 64)
		if err != nil || n < 0 {
			return 0, false
		}
		seconds = seconds*60 + int64(n)
	}
	return days*86400 + seconds, true
}

// teleParsePS parses `ps -p <pid> -o %cpu,rss,nlwp,etime` output. The PID is
// not printed by that command; it is supplied by the caller. A header line
// (first column not numeric) is ignored; RSS is KB, converted to MB.
func teleParsePS(out string) (*telePSParseResult, error) {
	for line := range strings.SplitSeq(out, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		cpu, err := strconv.ParseFloat(fields[0], 64)
		if err != nil || cpu < 0 {
			continue // header line
		}
		rssKB, err := strconv.ParseFloat(fields[1], 64)
		if err != nil || rssKB < 0 {
			continue
		}
		threads, err := strconv.Atoi(fields[2])
		if err != nil || threads < 0 {
			continue
		}
		uptime, ok := teleClock(fields[3])
		if !ok {
			uptime = 0
		}
		return &telePSParseResult{
			CPUPercent: teleRound1(cpu), RSSMb: teleRound1(rssKB / 1024),
			Threads: threads, UptimeSec: uptime,
		}, nil
	}
	return nil, errors.New("console telemetry: no process row in ps output")
}

// teleParseCIM parses the JSON array (or single object) from the PowerShell CIM query.
func teleParseCIM(out string) ([]teleCIMSample, error) {
	out = strings.TrimSpace(out)
	if out == "" {
		return nil, nil
	}
	var raw []json.RawMessage
	if err := json.Unmarshal([]byte(out), &raw); err != nil {
		var one json.RawMessage
		if err2 := json.Unmarshal([]byte(out), &one); err2 != nil {
			return nil, fmt.Errorf("console telemetry: parse CIM output: %w", err)
		}
		raw = []json.RawMessage{one}
	}
	samples := make([]teleCIMSample, 0, len(raw))
	for _, item := range raw {
		var s teleCIMSample
		if err := json.Unmarshal(item, &s); err != nil {
			continue
		}
		if s.PID > 0 {
			samples = append(samples, s)
		}
	}
	return samples, nil
}

// teleParseJstat parses `jstat -gc <pid>` output (KB); columns are matched by
// name so a changed column order cannot corrupt the result.
func teleParseJstat(out string) *HeapUsage {
	lines := strings.FieldsFunc(strings.TrimSpace(out), func(r rune) bool { return r == '\n' || r == '\r' })
	if len(lines) < 2 {
		return nil
	}
	cols := strings.Fields(lines[0])
	vals := strings.Fields(lines[1])
	if len(cols) != len(vals) {
		return nil
	}
	index := map[string]int{}
	for i, name := range cols {
		index[name] = i
	}
	if _, ok := index["EC"]; !ok {
		return nil
	}
	if _, ok := index["OC"]; !ok {
		return nil
	}
	get := func(name string) float64 {
		i, ok := index[name]
		if !ok {
			return 0
		}
		v, err := strconv.ParseFloat(vals[i], 64)
		if err != nil {
			return 0
		}
		return v
	}
	usedKB := get("EU") + get("OU") + get("S0U") + get("S1U")
	committedKB := get("EC") + get("OC") + get("S0C") + get("S1C")
	return &HeapUsage{
		UsedMb: teleRound1(usedKB / 1024), Committed: teleRound1(committedKB / 1024),
		MetaUsed: teleRound1(get("MU") / 1024), MetaMax: teleRound1(get("MC") / 1024),
		GCCount: int64(get("YGC") + get("FGC")),
	}
}

func teleRound1(v float64) float64 { return float64(int64(v*10+0.5)) / 10 }

func teleIsJavaType(ptype ProjectType) bool {
	switch ptype {
	case TypeBoot, TypeTomcat, TypeWebRoot:
		return true
	default:
		return false
	}
}

// teleJstatPath resolves jstat from JSTAT_PATH, then JAVA_HOME/bin, then PATH.
func teleJstatPath() string {
	if path := strings.TrimSpace(os.Getenv("JSTAT_PATH")); path != "" {
		return path
	}
	name := "jstat"
	if runtime.GOOS == "windows" {
		name = "jstat.exe"
	}
	if home := strings.TrimSpace(os.Getenv("JAVA_HOME")); home != "" {
		return filepath.Join(home, "bin", name)
	}
	if path, err := exec.LookPath(name); err == nil {
		return path
	}
	return ""
}

// SampleMetrics takes one live telemetry sample for a running process. CPU
// percent comes from ps on Unix and from a CIM query on Windows; Java project
// types additionally sample the JVM heap with jstat when it is resolvable.
func SampleMetrics(pid int, ptype ProjectType) (*Metrics, error) {
	if pid <= 0 {
		return nil, fmt.Errorf("console telemetry: invalid pid %d", pid)
	}
	m := &Metrics{PID: pid, History: MetricsHistory{CPU: []*float64{}, RSS: []*float64{}, Heap: []*float64{}}}
	if runtime.GOOS == "windows" {
		sample, err := teleSampleCIM(pid)
		if err != nil {
			return nil, err
		}
		m.CPUPercent = new(sample.CPUSec)
		m.RSSMb = new(teleRound1(sample.RSSBytes / 1024 / 1024))
		if sample.Threads > 0 {
			m.Threads = new(sample.Threads)
		}
		if sample.UptimeSec > 0 {
			m.UptimeSec = new(int64(sample.UptimeSec))
		}
	} else {
		row, err := teleSamplePS(pid)
		if err != nil {
			return nil, err
		}
		m.CPUPercent = new(row.CPUPercent)
		m.RSSMb = new(row.RSSMb)
		if row.Threads > 0 {
			m.Threads = new(row.Threads)
		}
		if row.UptimeSec > 0 {
			m.UptimeSec = new(row.UptimeSec)
		}
	}
	if teleIsJavaType(ptype) {
		if jstat := teleJstatPath(); jstat != "" {
			m.Heap = teleSampleHeap(jstat, pid)
		}
	}
	return m, nil
}

func teleSamplePS(pid int) (*telePSParseResult, error) {
	ctx, cancel := context.WithTimeout(context.Background(), teleSampleTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, "ps", "-p", strconv.Itoa(pid), "-o", "%cpu,rss,nlwp,etime").Output()
	if err != nil {
		return nil, fmt.Errorf("console telemetry: ps pid %d: %w", pid, err)
	}
	return teleParsePS(string(out))
}

func teleSampleCIM(pid int) (*teleCIMSample, error) {
	script := fmt.Sprintf(
		"$p=Get-CimInstance Win32_Process -Filter 'ProcessId=%d'; "+
			"if($p){[pscustomobject]@{pid=[int]$p.ProcessId;rss=[double]$p.WorkingSetSize;"+
			"cpuSec=[double](($p.KernelModeTime+$p.UserModeTime)/10000000);"+
			"uptimeSec=[double]((Get-Date)-$p.CreationDate).TotalSeconds;threads=[int]$p.ThreadCount}|ConvertTo-Json -Compress}",
		pid,
	)
	ctx, cancel := context.WithTimeout(context.Background(), teleSampleTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, "powershell", "-NoProfile", "-NonInteractive", "-Command", script).Output()
	if err != nil {
		return nil, fmt.Errorf("console telemetry: CIM pid %d: %w", pid, err)
	}
	samples, err := teleParseCIM(string(out))
	if err != nil || len(samples) == 0 {
		return nil, fmt.Errorf("console telemetry: no CIM sample for pid %d", pid)
	}
	return &samples[0], nil
}

func teleSampleHeap(jstat string, pid int) *HeapUsage {
	ctx, cancel := context.WithTimeout(context.Background(), teleHeapTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, jstat, "-gc", strconv.Itoa(pid)).Output()
	if err != nil {
		return nil
	}
	return teleParseJstat(string(out))
}

// teleRuntimeLogsDir returns the directory holding the managed console.log and
// build.log for a project. Two layouts exist: the older "logs/" subdirectory
// and the actual procSpawnDetached location (console.log written straight into
// runtime/<id>/). Probe both so the viewer never shows an empty log page just
// because the files landed in the runtime root.
func teleRuntimeLogsDir(p Project) string {
	if p.ID == "" {
		return ""
	}
	roots := teleStoreRoots()
	for _, root := range roots {
		base := filepath.Join(root, "runtime", filepath.FromSlash(p.ID))
		logs := filepath.Join(base, "logs")
		if teleIsDir(logs) {
			return logs
		}
		if teleIsDir(base) {
			return base
		}
	}
	if len(roots) == 0 {
		return ""
	}
	return filepath.Join(roots[0], "runtime", filepath.FromSlash(p.ID))
}

func teleStoreRoots() []string {
	roots := []string{}
	if root := strings.TrimSpace(os.Getenv("REASONIX_CONSOLE_HOME")); root != "" {
		roots = append(roots, root)
	}
	if home, err := os.UserHomeDir(); err == nil {
		roots = append(roots,
			filepath.Join(home, ".reasonix", "console"),
			filepath.Join(home, "Library", "Application Support", "reasonix", "console"),
			filepath.Join(home, ".config", "reasonix", "console"),
		)
	}
	return roots
}

func teleIsDir(path string) bool {
	st, err := os.Stat(path)
	return err == nil && st.IsDir()
}

// teleConfiguredLogDirs reads explicit log directories. ProjectConfig.LogDirs
// (store.go) is the normal source; the host passes them via the
// REASONIX_CONSOLE_LOG_DIRS environment variable (OS path list separator)
// until the wire type is extended.
func teleConfiguredLogDirs() []string {
	raw := os.Getenv("REASONIX_CONSOLE_LOG_DIRS")
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	out := []string{}
	for _, dir := range filepath.SplitList(raw) {
		if dir = strings.TrimSpace(dir); dir != "" && filepath.IsAbs(dir) {
			out = append(out, dir)
		}
	}
	return out
}

// DiscoverLogSources lists the managed console/build logs first, then the
// most recently modified log files from configured and inferred log dirs.
func DiscoverLogSources(p Project) []LogSource {
	return DiscoverLogSourcesIn(p, "")
}

// DiscoverLogSourcesIn is DiscoverLogSources with an explicit console store
// root. The window owns the real store root (which may be an isolated
// REASONIX_HOME); env probes cannot know it, so the caller passes it to make
// workspace stars find their runtime logs.
func DiscoverLogSourcesIn(p Project, storeRoot string) []LogSource {
	logsDir := teleRuntimeLogsDir(p)
	if storeRoot != "" && p.ID != "" {
		// The window's own store root is authoritative over env probes.
		candidate := filepath.Join(storeRoot, "runtime", filepath.FromSlash(p.ID))
		if teleIsDir(candidate) || logsDir == "" {
			logsDir = candidate
		}
	}
	sources := make([]LogSource, 0, 2)
	for _, name := range []string{"console.log", "build.log"} {
		path := filepath.Join(logsDir, name)
		src := LogSource{ID: name, Label: name, Path: path, Managed: true}
		if st, err := os.Stat(path); err == nil {
			src.Size, src.Mtime = st.Size(), st.ModTime().UTC().Format(time.RFC3339)
		}
		sources = append(sources, src)
	}

	seen := map[string]bool{}
	for _, dir := range teleConfiguredLogDirs() {
		if seen[dir] {
			continue
		}
		seen[dir] = true
		sources = append(sources, teleDiscoverDir(dir)...)
	}
	for _, dir := range teleInferLogDirs(p) {
		if seen[dir] {
			continue
		}
		seen[dir] = true
		sources = append(sources, teleDiscoverDir(dir)...)
	}
	return sources
}

// teleDiscoverDir returns up to 40 files sorted by modification time desc.
func teleDiscoverDir(dir string) []LogSource {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	type candidate struct {
		info os.FileInfo
		path string
	}
	candidates := make([]candidate, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || !teleLogNamePattern.MatchString(entry.Name()) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		candidates = append(candidates, candidate{info: info, path: filepath.Join(dir, entry.Name())})
	}
	sort.Slice(candidates, func(i, j int) bool {
		if candidates[i].info.ModTime().Equal(candidates[j].info.ModTime()) {
			return candidates[i].path < candidates[j].path
		}
		return candidates[i].info.ModTime().After(candidates[j].info.ModTime())
	})
	if len(candidates) > teleMaxLogFiles {
		candidates = candidates[:teleMaxLogFiles]
	}
	out := make([]LogSource, 0, len(candidates))
	for _, c := range candidates {
		out = append(out, LogSource{
			ID: c.path, Label: filepath.Base(c.path), Path: c.path, Dir: dir,
			Managed: false, Size: c.info.Size(), Mtime: c.info.ModTime().UTC().Format(time.RFC3339),
		})
	}
	return out
}

// teleInferLogDirs reads logback/log4j config files from standard locations
// and extracts absolute */logs paths, mirroring scan.js detectLogDirs.
func teleInferLogDirs(p Project) []string {
	if p.Dir == "" {
		return nil
	}
	found := []string{}
	seen := map[string]bool{}
	for _, rel := range []string{filepath.Join("src", "main", "resources"), filepath.Join("src", "conf"), "conf"} {
		dir := filepath.Join(p.Dir, rel)
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			if entry.IsDir() || !teleLogConfigPattern.MatchString(entry.Name()) {
				continue
			}
			body, err := os.ReadFile(filepath.Join(dir, entry.Name()))
			if err != nil {
				continue
			}
			for line := range strings.SplitSeq(string(body), "\n") {
				line = strings.TrimSpace(strings.TrimSuffix(line, "\r"))
				if strings.HasPrefix(line, "#") {
					continue
				}
				for _, match := range teleLogPathPattern.FindAllString(line, -1) {
					path := filepath.Clean(match)
					if !filepath.IsAbs(path) || seen[path] {
						continue
					}
					seen[path] = true
					found = append(found, path)
				}
			}
		}
	}
	return found
}

// teleNormalizeRel cleans a watch-event path to a slash-separated relative
// path. Traversal, absolute paths and empty segments are rejected.
func teleNormalizeRel(rel string) string {
	rel = strings.ReplaceAll(strings.TrimSpace(rel), "\\", "/")
	rel = strings.TrimPrefix(rel, "./")
	rel = strings.TrimSuffix(rel, "/")
	if rel == "" || rel == "." || rel == ".." || strings.HasPrefix(rel, "../") || strings.Contains(rel, "/../") || strings.HasSuffix(rel, "/..") {
		return ""
	}
	return rel
}

// teleShouldSkip rejects hidden/backup/node_modules paths and explicit excludes.
func teleShouldSkip(rel string, exclude []string) bool {
	if rel == "" {
		return true
	}
	for seg := range strings.SplitSeq(rel, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return true
		}
		if seg == "node_modules" || strings.HasPrefix(seg, ".") || strings.HasSuffix(seg, "~") || strings.HasSuffix(seg, ".swp") {
			return true
		}
	}
	for _, prefix := range exclude {
		prefix = teleNormalizeRel(prefix)
		if prefix != "" && (rel == prefix || strings.HasPrefix(rel, prefix+"/")) {
			return true
		}
	}
	return false
}

// teleSafeTarget resolves rel under root, rejecting traversal and absolute paths.
func teleSafeTarget(root, rel string) (string, error) {
	base, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	rel = strings.ReplaceAll(rel, "/", string(filepath.Separator))
	if rel == "" || filepath.IsAbs(rel) {
		return "", fmt.Errorf("console telemetry: illegal relative path %q", rel)
	}
	target := filepath.Clean(filepath.Join(base, rel))
	if target == base || !strings.HasPrefix(target, base+string(filepath.Separator)) {
		return "", fmt.Errorf("console telemetry: illegal relative path %q", rel)
	}
	return target, nil
}

// teleExplodedWebappDir resolves the exploded Tomcat deployment directory.
// REASONIX_CONSOLE_EXPLODED is an explicit hint from the host; the fallback
// checks the common target/<name> layout.
func teleExplodedWebappDir(p Project) string {
	if hint := strings.TrimSpace(os.Getenv("REASONIX_CONSOLE_EXPLODED")); hint != "" && teleIsDir(filepath.Join(hint, "WEB-INF")) {
		return hint
	}
	if p.Dir == "" {
		return ""
	}
	entries, err := os.ReadDir(filepath.Join(p.Dir, "target"))
	if err != nil {
		return ""
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		dir := filepath.Join(p.Dir, "target", entry.Name())
		if teleIsDir(filepath.Join(dir, "WEB-INF")) {
			return dir
		}
	}
	return ""
}

// telePlanStaticSync mirrors planStaticSync: only exploded Tomcat deployments
// and WebRoot projects can hot-sync static/templates/webapp trees.
func telePlanStaticSync(p Project) ([]teleStaticMapping, string) {
	if !p.Runnable || (p.Mode != ModeTomcat && p.Mode != ModeWebRoot) {
		return nil, "仅 Tomcat 爆炸部署或 WebRoot 项目支持静态热同步"
	}
	mappings := []teleStaticMapping{}
	if p.Mode == ModeTomcat {
		if p.Dir == "" {
			return nil, "缺少项目目录"
		}
		resources := filepath.Join(p.Dir, "src", "main", "resources")
		exploded := teleExplodedWebappDir(p)
		if exploded == "" {
			return nil, "当前不是爆炸部署（缺少 exploded 目录），请先编译并改用 Tomcat 运行"
		}
		classes := filepath.Join(exploded, "WEB-INF", "classes")
		for _, name := range []string{"static", "templates"} {
			source := filepath.Join(resources, name)
			if !teleIsDir(source) {
				continue
			}
			mappings = append(mappings, teleStaticMapping{
				Name: name, SourceRoot: source,
				TargetRoots: []string{classes},
			})
		}
		webapp := filepath.Join(p.Dir, "src", "main", "webapp")
		if teleIsDir(webapp) {
			mappings = append(mappings, teleStaticMapping{
				Name: "webapp", SourceRoot: webapp,
				TargetRoots: []string{exploded}, Exclude: []string{"WEB-INF", "META-INF"},
			})
		}
	} else if p.Legacy != nil {
		if p.Legacy.ConfDir == "" || p.Legacy.WebRoot == "" {
			return nil, "未识别 WebRoot 配置目录或 classes 目录"
		}
		classes := filepath.Join(p.Legacy.WebRoot, "WEB-INF", "classes")
		for _, name := range []string{"static", "templates"} {
			source := filepath.Join(p.Legacy.ConfDir, name)
			if !teleIsDir(source) {
				continue
			}
			mappings = append(mappings, teleStaticMapping{
				Name: name, SourceRoot: source, TargetRoots: []string{filepath.Join(classes, name)},
			})
		}
	}
	if len(mappings) == 0 {
		return nil, "未找到 src/main/resources/static、templates 或 src/main/webapp"
	}
	return mappings, ""
}

// teleStaticSyncOnce copies each source file to every target root and removes
// stale files from targets; returns the number of copied files.
func teleStaticSyncOnce(mappings []teleStaticMapping) (int, error) {
	copied := 0
	var firstErr error
	for _, mapping := range mappings {
		files, err := teleListFiles(mapping.SourceRoot, mapping.Exclude)
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		wanted := map[string]bool{}
		for _, rel := range files {
			wanted[rel] = true
			for _, target := range mapping.TargetRoots {
				if err := teleCopyFile(filepath.Join(mapping.SourceRoot, filepath.FromSlash(rel)), filepath.Join(target, filepath.FromSlash(rel))); err != nil {
					if firstErr == nil {
						firstErr = fmt.Errorf("copy %s: %w", rel, err)
					}
					continue
				}
			}
			copied++
		}
		for _, target := range mapping.TargetRoots {
			stale, err := teleListFiles(target, mapping.Exclude)
			if err != nil {
				continue
			}
			for _, rel := range stale {
				if !wanted[rel] {
					_ = os.Remove(filepath.Join(target, filepath.FromSlash(rel)))
				}
			}
		}
	}
	return copied, firstErr
}

// SyncStaticFiles performs one static-file hot-sync pass for a project. It is
// a framework entry point: a host watcher can call it after a 120 ms debounce
// or on a 1 s poll fallback (teleDebounce / telePollInterval document the
// upstream cadence). The copy/cleanup semantics are implemented by
// teleListFiles / teleCopyFile / teleStaticSyncOnce.
func SyncStaticFiles(p Project) error {
	if !p.Runnable {
		return nil
	}
	if p.Mode != ModeTomcat && p.Mode != ModeWebRoot {
		return nil
	}
	mappings, reason := telePlanStaticSync(p)
	if len(mappings) == 0 {
		return fmt.Errorf("console static sync: %s", reason)
	}
	_, err := teleStaticSyncOnce(mappings)
	return err
}

func teleListFiles(root string, exclude []string) ([]string, error) {
	out := []string{}
	if root == "" || !teleIsDir(root) {
		return out, nil
	}
	var walk func(string)
	walk = func(rel string) {
		entries, err := os.ReadDir(filepath.Join(root, filepath.FromSlash(rel)))
		if err != nil {
			return // a directory may vanish while walking
		}
		for _, entry := range entries {
			child := entry.Name()
			if rel != "" {
				child = rel + "/" + child
			}
			if teleShouldSkip(child, exclude) {
				continue
			}
			if entry.IsDir() {
				walk(child)
			} else if entry.Type().IsRegular() {
				out = append(out, child)
			}
		}
	}
	walk("")
	sort.Strings(out)
	return out, nil
}

func teleCopyFile(src, dst string) error {
	rel, err := filepath.Rel(filepath.Dir(dst), dst)
	if err != nil {
		return err
	}
	if _, err := teleSafeTarget(filepath.Dir(dst), rel); err != nil {
		return err
	}
	body, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	info, err := os.Stat(src)
	if err != nil {
		return err
	}
	return fileutil.AtomicWriteFile(dst, body, info.Mode().Perm()&teleSyncFilePerm)
}

// TailLog returns the final `lines` lines of a log file. Public seam for the
// console HTTP routes over teleTail.
func TailLog(path string, lines int) string { return teleTail(path, lines) }

// teleTail reads the final `lines` lines of a log file, capped at 1 MiB;
// companion helper for the log viewer using DiscoverLogSources.
func teleTail(path string, lines int) string {
	if lines <= 0 {
		lines = 500
	}
	st, err := os.Stat(path)
	if err != nil || st.Size() <= 0 {
		return ""
	}
	size := st.Size()
	start := int64(0)
	if size > teleLogTailBytes {
		start = size - teleLogTailBytes
	}
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	buf := make([]byte, size-start)
	if _, err := f.ReadAt(buf, start); err != nil && !errors.Is(err, io.EOF) {
		return ""
	}
	text := string(buf)
	if start > 0 {
		if idx := strings.IndexByte(text, '\n'); idx >= 0 {
			text = text[idx+1:]
		}
	}
	parts := strings.Split(strings.TrimSuffix(text, "\n"), "\n")
	if len(parts) > lines {
		parts = parts[len(parts)-lines:]
	}
	return strings.Join(parts, "\n")
}
