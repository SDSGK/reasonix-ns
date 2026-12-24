// Package console owns the project-launching subsystem ported from
// project-console: scanning local Java/Vite projects, persisting their run
// configuration under Reasonix's user state root, and driving start/stop/build.
//
// Design decisions and the mapping to Reasonix workspaces are recorded in
// DESIGN-config.md in this directory.
package console

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"reasonix/internal/base/fileutil"
)

const (
	// DefaultHost is loopback only; exposure to other devices is the job of
	// Reasonix DeviceShare, never this package.
	DefaultHost = "127.0.0.1"
	// DefaultPort means "no dedicated listener": the console is served by the
	// kernel HTTP server. A non-zero value requests a standalone listener.
	DefaultPort = 0

	defaultJdk        = "jdk8"
	defaultVMArgs     = "-Dfile.encoding=UTF-8"
	defaultXmx        = "512m"
	defaultXms        = "512m"
	defaultBuildArgs  = "clean package -DskipTests"
	defaultStartWait  = 90000
	defaultStopWait   = 20000
	configFilePerm    = 0o600
	configDirPerm     = 0o700
	settingsFileName  = "settings.json"
	projectsFileName  = "projects.json"
	usageFileName     = "usage.json"
	changeLogFileName = "change-log.jsonl"
	runtimeDirName    = "runtime"
)

var (
	idPattern         = regexp.MustCompile(`^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$`)
	heapSizePattern   = regexp.MustCompile(`^[0-9]+[kmgKMG]$`)
	contextPathRegexp = regexp.MustCompile(`^(/[A-Za-z0-9._~!$&'()*+,;=:@/-]*)?$`)
)

// Settings is the global run configuration, persisted as settings.json.
type Settings struct {
	Host              string            `json:"host"`
	Port              int               `json:"port"`
	TomcatBindAddress string            `json:"tomcatBindAddress"`
	Folders           []Folder          `json:"folders"`
	ExtraProjects     []string          `json:"extraProjects"`
	TomcatHome        string            `json:"tomcatHome"`
	MavenHome         string            `json:"mavenHome"`
	// MavenHomes / NodeHomes list every installation on this machine; the
	// singular fields above say which one is currently selected.
	MavenHomes        []string          `json:"mavenHomes,omitempty"`
	NodeHome          string            `json:"nodeHome"`
	NodeHomes         []string          `json:"nodeHomes,omitempty"`
	JDKs              map[string]string `json:"jdks"`
	DefaultJDK        string            `json:"defaultJdk"`
	DefaultVMArgs     string            `json:"defaultVmArgs"`
	DefaultXmx        string            `json:"defaultXmx"`
	DefaultXms        string            `json:"defaultXms"`
	DefaultBuildArgs  string            `json:"defaultBuildArgs"`
	StartWaitMs       int               `json:"startWaitMs"`
	StopTimeoutMs     int               `json:"stopTimeoutMs"`
}

// Folder is one stable scan root. ID never changes when Name or Path changes,
// and prefixes every project id discovered under it.
type Folder struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Path    string `json:"path"`
	Enabled bool   `json:"enabled"`
}

// ProjectConfig is a per-project override, persisted as values in projects.json.
type ProjectConfig struct {
	Enabled       bool     `json:"enabled"`
	Hidden        bool     `json:"hidden,omitempty"`
	StaticSync    bool     `json:"staticSync,omitempty"`
	Mode          string   `json:"mode,omitempty"`
	Port          *int     `json:"port,omitempty"`
	ShutdownPort  *int     `json:"shutdownPort,omitempty"`
	ContextPath   string   `json:"contextPath,omitempty"`
	VMArgs        string   `json:"vmArgs,omitempty"`
	ProgramArgs   string   `json:"programArgs,omitempty"`
	BuildArgs     string   `json:"buildArgs,omitempty"`
	BuildScript   string   `json:"buildScript,omitempty"`
	Xmx           string   `json:"xmx,omitempty"`
	Xms           string   `json:"xms,omitempty"`
	JDK           string   `json:"jdk,omitempty"`
	LogDirs       []string `json:"logDirs,omitempty"`
	Notes         string   `json:"notes,omitempty"`
	WorkspaceRoot string   `json:"workspaceRoot,omitempty"`
	// PreLaunchCommand runs in the project directory before the service, in the
	// same shell (via `exec`), so `nvm use 18` / `conda activate` reach the
	// service. Empty means no pre-launch step.
	PreLaunchCommand string `json:"preLaunchCommand,omitempty"`
}

// ProjectConfigs maps a stable project id to its override.
type ProjectConfigs map[string]ProjectConfig

// Usage tracks cumulative launches and a decaying activity score.
type Usage struct {
	Count  int      `json:"count"`
	LastAt *string  `json:"lastAt,omitempty"`
	Score  float64  `json:"score,omitempty"`
	Events []string `json:"events,omitempty"`
}

// Defaults returns the cross-platform baseline: no scan roots and no toolchain
// paths, filled in later by the settings page or environment probing.
func DefaultSettings() Settings {
	return Settings{
		Host:              DefaultHost,
		Port:              DefaultPort,
		TomcatBindAddress: DefaultHost,
		Folders:           []Folder{},
		ExtraProjects:     []string{},
		TomcatHome:        "",
		MavenHome:         "",
		MavenHomes:        []string{},
		NodeHome:          "",
		NodeHomes:         []string{},
		JDKs:              map[string]string{},
		DefaultJDK:        defaultJdk,
		DefaultVMArgs:     defaultVMArgs,
		DefaultXmx:        defaultXmx,
		DefaultXms:        defaultXms,
		DefaultBuildArgs:  defaultBuildArgs,
		StartWaitMs:       defaultStartWait,
		StopTimeoutMs:     defaultStopWait,
	}
}

// Store reads and writes console configuration and runtime state under a single
// user-state directory. All writes are atomic; concurrent callers must serialize
// through Store methods (each method takes its own lock).
type Store struct {
	root string
}

// NewStore creates a Store rooted at dir. The caller resolves dir from the
// Reasonix user state root (config.MemoryUserDir()), appending "console".
func NewStore(dir string) (*Store, error) {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return nil, errors.New("console store: empty directory")
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil, fmt.Errorf("console store: resolve path: %w", err)
	}
	return &Store{root: abs}, nil
}

// Root returns the store's absolute root directory.
func (s *Store) Root() string { return s.root }

// SettingsPath is the file settings are persisted to.
func (s *Store) SettingsPath() string { return filepath.Join(s.root, settingsFileName) }

// ProjectsPath is the file per-project overrides are persisted to.
func (s *Store) ProjectsPath() string { return filepath.Join(s.root, projectsFileName) }

// UsagePath is the file usage counters are persisted to.
func (s *Store) UsagePath() string { return filepath.Join(s.root, usageFileName) }

// RuntimeDir returns <root>/runtime, creating it when needed.
func (s *Store) RuntimeDir() (string, error) {
	dir := filepath.Join(s.root, runtimeDirName)
	if err := os.MkdirAll(dir, configDirPerm); err != nil {
		return "", fmt.Errorf("console store: create runtime dir: %w", err)
	}
	return dir, nil
}

// RuntimeBase returns <root>/runtime, the base that jobsProjectDir joins with
// a project id to form the single-layer runtime dir <root>/runtime/<id>.
func (s *Store) RuntimeBase() (string, error) { return s.RuntimeDir() }

// ProjectRuntimeDir returns the runtime directory for one project id, creating
// it when needed. The id is validated first so it cannot escape the store.
func (s *Store) ProjectRuntimeDir(id string) (string, error) {
	if err := ValidateProjectID(id); err != nil {
		return "", err
	}
	base, err := s.RuntimeDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(base, filepath.FromSlash(id))
	if err := os.MkdirAll(dir, configDirPerm); err != nil {
		return "", fmt.Errorf("console store: create project runtime dir: %w", err)
	}
	return dir, nil
}

// Ensure creates the store root with private permissions.
func (s *Store) Ensure() error {
	if err := os.MkdirAll(s.root, configDirPerm); err != nil {
		return fmt.Errorf("console store: create root: %w", err)
	}
	return os.Chmod(s.root, configDirPerm)
}

// LoadSettings reads settings.json, returning defaults when the file is absent.
func (s *Store) LoadSettings() (Settings, error) {
	set := DefaultSettings()
	if err := readJSONIfExists(s.SettingsPath(), &set); err != nil {
		return set, err
	}
	// A hand-edited file may omit whole maps or slices; restore the non-nil
	// baseline so callers can append without nil checks.
	if set.Folders == nil {
		set.Folders = []Folder{}
	}
	if set.ExtraProjects == nil {
		set.ExtraProjects = []string{}
	}
	if set.JDKs == nil {
		set.JDKs = map[string]string{}
	}
	if set.MavenHomes == nil {
		set.MavenHomes = []string{}
	}
	if set.NodeHomes == nil {
		set.NodeHomes = []string{}
	}
	// A hand-edited file may name a current home but not list it; keep the two
	// in sync so the picker always shows the active installation.
	if set.MavenHome != "" && !slices.Contains(set.MavenHomes, set.MavenHome) {
		set.MavenHomes = append([]string{set.MavenHome}, set.MavenHomes...)
	}
	if set.NodeHome != "" && !slices.Contains(set.NodeHomes, set.NodeHome) {
		set.NodeHomes = append([]string{set.NodeHome}, set.NodeHomes...)
	}
	return set, nil
}

// SaveSettings validates and atomically writes settings.json.
func (s *Store) SaveSettings(set Settings) error {
	if err := ValidateSettings(set); err != nil {
		return err
	}
	return s.writeJSON(s.SettingsPath(), set, "settings")
}

// LoadProjects reads projects.json, returning an empty map when absent.
func (s *Store) LoadProjects() (ProjectConfigs, error) {
	cfgs := ProjectConfigs{}
	if err := readJSONIfExists(s.ProjectsPath(), &cfgs); err != nil {
		return cfgs, err
	}
	if cfgs == nil {
		cfgs = ProjectConfigs{}
	}
	return cfgs, nil
}

// SaveProjects validates ids and atomically writes projects.json.
func (s *Store) SaveProjects(cfgs ProjectConfigs) error {
	for id, cfg := range cfgs {
		if err := ValidateProjectID(id); err != nil {
			return err
		}
		if err := ValidateProjectConfig(cfg); err != nil {
			return fmt.Errorf("project %s: %w", id, err)
		}
	}
	return s.writeJSON(s.ProjectsPath(), cfgs, "projects")
}

// LoadUsage reads usage.json, returning a zero value when absent.
func (s *Store) LoadUsage() (map[string]Usage, error) {
	usage := map[string]Usage{}
	if err := readJSONIfExists(s.UsagePath(), &usage); err != nil {
		return usage, err
	}
	if usage == nil {
		usage = map[string]Usage{}
	}
	return usage, nil
}

// SaveUsage atomically writes usage.json.
func (s *Store) SaveUsage(usage map[string]Usage) error {
	return s.writeJSON(s.UsagePath(), usage, "usage")
}

// ValidateProjectID accepts only slash-separated ASCII components so an id is
// always a safe runtime directory name.
func ValidateProjectID(id string) error {
	if !idPattern.MatchString(id) {
		return fmt.Errorf("console: invalid project id %q", id)
	}
	for part := range strings.SplitSeq(id, "/") {
		if part == "." || part == ".." {
			return fmt.Errorf("console: invalid project id %q", id)
		}
	}
	return nil
}

// ValidateSettings checks the invariants every consumer can rely on.
func ValidateSettings(s Settings) error {
	seen := map[string]bool{}
	for _, f := range s.Folders {
		if !idPattern.MatchString(f.ID) || f.ID == "" {
			return fmt.Errorf("console: invalid folder id %q", f.ID)
		}
		if seen[f.ID] {
			return fmt.Errorf("console: duplicate folder id %q", f.ID)
		}
		seen[f.ID] = true
		if strings.TrimSpace(f.Path) == "" || !filepath.IsAbs(f.Path) {
			return fmt.Errorf("console: folder %q path must be absolute", f.ID)
		}
		if strings.ContainsAny(f.Name, "\r\n") {
			return fmt.Errorf("console: folder %q name must not contain newlines", f.ID)
		}
	}
	for _, p := range s.ExtraProjects {
		if !filepath.IsAbs(p) {
			return fmt.Errorf("console: extra project path must be absolute: %q", p)
		}
	}
	if s.Port < 0 || s.Port > 65535 {
		return fmt.Errorf("console: port out of range: %d", s.Port)
	}
	if s.StartWaitMs < 0 || s.StopTimeoutMs < 0 {
		return errors.New("console: timeouts must not be negative")
	}
	for _, key := range []string{"DefaultVMArgs", "DefaultBuildArgs"} {
		var v string
		switch key {
		case "DefaultVMArgs":
			v = s.DefaultVMArgs
		case "DefaultBuildArgs":
			v = s.DefaultBuildArgs
		}
		if strings.ContainsAny(v, "\r\n") {
			return fmt.Errorf("console: %s must not contain newlines", key)
		}
	}
	if !heapSizePattern.MatchString(s.DefaultXmx) || !heapSizePattern.MatchString(s.DefaultXms) {
		return errors.New("console: default heap sizes must look like 512m")
	}
	return nil
}

// ValidateProjectConfig checks one override before it is persisted.
func ValidateProjectConfig(c ProjectConfig) error {
	if c.Mode != "" && c.Mode != "tomcat" && c.Mode != "boot" && c.Mode != "web" && c.Mode != "webroot" {
		return fmt.Errorf("console: invalid run mode %q", c.Mode)
	}
	for name, port := range map[string]*int{"port": c.Port, "shutdownPort": c.ShutdownPort} {
		if port != nil && (*port < 1 || *port > 65535) {
			return fmt.Errorf("console: %s out of range: %d", name, *port)
		}
	}
	if !contextPathRegexp.MatchString(c.ContextPath) {
		return fmt.Errorf("console: invalid context path %q", c.ContextPath)
	}
	for name, v := range map[string]string{
		"vmArgs": c.VMArgs, "programArgs": c.ProgramArgs, "buildArgs": c.BuildArgs,
		"buildScript": c.BuildScript, "notes": c.Notes,
	} {
		if strings.ContainsAny(v, "\r\n") {
			return fmt.Errorf("console: %s must not contain newlines", name)
		}
	}
	if c.Xmx != "" && !heapSizePattern.MatchString(c.Xmx) {
		return fmt.Errorf("console: invalid xmx %q", c.Xmx)
	}
	if c.Xms != "" && !heapSizePattern.MatchString(c.Xms) {
		return fmt.Errorf("console: invalid xms %q", c.Xms)
	}
	for _, dir := range c.LogDirs {
		if !filepath.IsAbs(dir) {
			return fmt.Errorf("console: log dir must be absolute: %q", dir)
		}
	}
	if c.WorkspaceRoot != "" && !filepath.IsAbs(c.WorkspaceRoot) {
		return errors.New("console: workspaceRoot must be absolute")
	}
	// Pre-launch commands are shell scripts, so they may contain newlines, but
	// keep them bounded and free of NUL so they cannot be used to smuggle a
	// truncated/embedded script past the audit log.
	if len(c.PreLaunchCommand) > 4096 {
		return errors.New("console: preLaunchCommand too long (max 4096 bytes)")
	}
	if strings.ContainsRune(c.PreLaunchCommand, 0) {
		return errors.New("console: preLaunchCommand must not contain NUL")
	}
	return nil
}

func (s *Store) writeJSON(path string, v any, label string) error {
	if err := s.Ensure(); err != nil {
		return err
	}
	body, err := marshalIndent(v)
	if err != nil {
		return fmt.Errorf("console store: encode %s: %w", label, err)
	}
	if err := fileutil.AtomicWriteFile(path, body, configFilePerm); err != nil {
		return fmt.Errorf("console store: write %s: %w", label, err)
	}
	if err := s.appendChange(fmt.Sprintf("write %s", label)); err != nil {
		// An audit-log failure does not invalidate the committed config, but
		// it must not be silent: the caller sees it as an error from save.
		return err
	}
	return nil
}

func (s *Store) appendChange(text string) error {
	logPath := filepath.Join(s.root, changeLogFileName)
	line := fmt.Sprintf("%s %s\n", nowRFC3339(), text)
	f, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, configFilePerm)
	if err != nil {
		return fmt.Errorf("console store: open change log: %w", err)
	}
	defer f.Close()
	if _, err := f.WriteString(line); err != nil {
		return fmt.Errorf("console store: append change log: %w", err)
	}
	return nil
}
