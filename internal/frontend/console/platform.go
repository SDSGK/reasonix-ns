// Package console platform file probes the local toolchain and returns
// suggested values for the settings page; it never mutates Settings.
// The probe mirrors project-console conventions: macOS uses java_home -v
// and Homebrew prefixes, Windows honours JAVA_HOME/M2_HOME and `where`,
// and NodeHome is a bin directory containing npm. Every suggestion is
// checked with os.Stat, so the settings page only sees usable directories.
package console

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// Toolchain is a set of suggested tool locations. Empty fields mean "nothing
// detected"; the settings page may keep the user's existing value instead.
type Toolchain struct {
	JavaHome   string            `json:"javaHome"`
	MavenHome  string            `json:"mavenHome"`
	NodeBin    string            `json:"nodeBin"`
	TomcatHome string            `json:"tomcatHome"`
	JDKs       map[string]string `json:"jdks"`
}

// platformProbeTimeout bounds every external command so DetectToolchain always
// returns promptly even if a brew/java_home helper hangs.
const platformProbeTimeout = 3 * time.Second

// DetectToolchain collects all suggestions in one snapshot. JDKs is always
// non-nil so JSON consumers see {} rather than null when nothing is installed.
func DetectToolchain() Toolchain {
	jdks := detectPlatformJDKs()
	javaHome := FindJavaHome()
	if javaHome == "" {
		// Fall back to any discovered JDK so the jdk8 default still has a
		// concrete home to suggest.
		for _, name := range []string{"jdk8", "jdk11", "jdk17"} {
			if home := jdks[name]; home != "" {
				javaHome = home
				break
			}
		}
	}
	return Toolchain{
		JavaHome:   javaHome,
		MavenHome:  FindMavenHome(),
		NodeBin:    FindNodeBin(),
		TomcatHome: findPlatformTomcatHome(),
		JDKs:       jdks,
	}
}

// FindJavaHome suggests a JAVA_HOME: an explicit environment variable first,
// then the platform's default JDK probe.
func FindJavaHome() string {
	if v := strings.TrimSpace(os.Getenv("JAVA_HOME")); v != "" {
		if home := platformFirstExisting([]string{v}, os.Stat); home != "" {
			return home
		}
	}
	return platformJavaHomeFor("")
}

// FindMavenHome suggests a Maven installation directory.
func FindMavenHome() string {
	return platformFirstExisting(platformMavenCandidates(), os.Stat)
}

// FindNodeBin suggests a directory containing node/npm (Settings.NodeHome).
func FindNodeBin() string {
	return platformFirstExisting(platformNodeCandidates(), os.Stat)
}

// platformFirstExisting returns the first candidate that stats as a directory.
// stat is injected so unit tests never depend on the host's installations.
func platformFirstExisting(candidates []string, stat func(string) (os.FileInfo, error)) string {
	for _, candidate := range candidates {
		p := strings.TrimSpace(candidate)
		if p == "" {
			continue
		}
		info, err := stat(p)
		if err == nil && info != nil && info.IsDir() {
			return p
		}
	}
	return ""
}

// platformRun runs a probe command with a bounded context and returns the
// first non-empty trimmed stdout line. Errors and empty output are silently
// ignored: probing is best-effort by design.
func platformRun(name string, args ...string) string {
	ctx, cancel := context.WithTimeout(context.Background(), platformProbeTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, name, args...).Output()
	if err != nil {
		return ""
	}
	for line := range strings.SplitSeq(string(out), "\n") {
		if line = strings.TrimSpace(line); line != "" {
			return line
		}
	}
	return ""
}

// platformNormalizeDir expands ~, trims quotes Windows PATH entries may carry,
// and makes the candidate absolute when possible. Invalid candidates are
// dropped so platformFirstExisting never stats a nonsense path.
func platformNormalizeDir(in string) string {
	p := strings.TrimSpace(in)
	if len(p) >= 2 && p[0] == '"' && p[len(p)-1] == '"' {
		p = strings.TrimSpace(p[1 : len(p)-1])
	}
	if p == "" {
		return ""
	}
	if p == "~" || strings.HasPrefix(p, "~/") || strings.HasPrefix(p, `~\`) {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			p = filepath.Join(home, p[2:])
		} else {
			return ""
		}
	}
	if abs, err := filepath.Abs(p); err == nil {
		return filepath.Clean(abs)
	}
	return ""
}

// platformAppendUnique appends normalized, deduplicated candidates.
func platformAppendUnique(dst []string, candidates ...string) []string {
	seen := make(map[string]bool, len(dst))
	for _, v := range dst {
		seen[v] = true
	}
	for _, raw := range candidates {
		p := platformNormalizeDir(raw)
		if p == "" || seen[p] {
			continue
		}
		seen[p] = true
		dst = append(dst, p)
	}
	return dst
}

// detectPlatformJDKs fills jdk8/jdk11/jdk17 from /usr/libexec/java_home (macOS),
// JAVA_HOME/Program Files (Windows), or standard JVM roots (Linux/others).
func detectPlatformJDKs() map[string]string {
	out := map[string]string{}
	for _, entry := range []struct{ name, version string }{
		{"jdk8", "1.8"},
		{"jdk11", "11"},
		{"jdk17", "17"},
	} {
		if home := platformJavaHomeFor(entry.version); home != "" {
			out[entry.name] = home
		}
	}
	return out
}

// platformJavaHomeFor resolves a JDK home for one version selector. An empty
// selector means "whatever the platform considers the default".
func platformJavaHomeFor(version string) string {
	if runtime.GOOS == "windows" {
		return platformWindowsJavaHome(version)
	}
	return platformUnixJavaHome(version)
}

func platformUnixJavaHome(version string) string {
	candidates := []string{}
	if runtime.GOOS == "darwin" {
		args := []string{}
		if version != "" {
			args = append(args, "-v", version)
		}
		if home := platformRun("/usr/libexec/java_home", args...); home != "" {
			candidates = append(candidates, home)
		}
	}
	if home := strings.TrimSpace(os.Getenv("JAVA_HOME")); home != "" {
		candidates = append(candidates, home)
	}
	// Homebrew JDK taps and common manual installs.
	candidates = append(candidates,
		platformBrewPrefix("openjdk@"+version),
		platformBrewPrefix("openjdk"),
	)
	candidates = append(candidates,
		"/Library/Java/JavaVirtualMachines/temurin-"+version+".jdk/Contents/Home",
		"/Library/Java/JavaVirtualMachines/jdk-"+version+".jdk/Contents/Home",
		"/Library/Java/JavaVirtualMachines/corretto-"+version+"/Contents/Home",
		"/usr/lib/jvm/java-"+version+"-openjdk",
		"/usr/lib/jvm/java-"+version+"-openjdk-"+runtime.GOARCH,
		"/opt/homebrew/opt/openjdk@"+version,
	)
	if home := platformFirstExisting(candidates, os.Stat); home != "" {
		return home
	}
	// Last resort: ask the shell where java lives, then walk one directory up
	// from its bin directory.
	if java := platformRun("sh", "-c", "command -v java"); java != "" {
		if resolved := platformResolveJavaHome(java); resolved != "" {
			return resolved
		}
	}
	return ""
}

func platformWindowsJavaHome(version string) string {
	candidates := []string{}
	if home := strings.TrimSpace(os.Getenv("JAVA_HOME")); home != "" {
		candidates = append(candidates, home)
	}
	for _, root := range platformWindowsProgramFiles() {
		candidates = append(candidates,
			filepath.Join(root, "Java", "jdk-"+version),
			filepath.Join(root, "Java", "jdk"+version),
			filepath.Join(root, "Eclipse Adoptium", "jdk-"+version+"-hotspot"),
			filepath.Join(root, "Microsoft", "jdk-"+version+"-hotspot"),
		)
	}
	if home := platformFirstExisting(candidates, os.Stat); home != "" {
		return home
	}
	if java := platformRun("where", "java"); java != "" {
		if resolved := platformResolveJavaHome(java); resolved != "" {
			return resolved
		}
	}
	return ""
}

// platformResolveJavaHome turns an absolute java executable path into a
// JAVA_HOME by dropping the trailing bin directory (and bin\server on some
// Windows installs).
func platformResolveJavaHome(java string) string {
	p := platformNormalizeDir(java)
	if p == "" {
		return ""
	}
	if info, err := os.Stat(p); err != nil || info.IsDir() {
		return ""
	}
	dir := filepath.Dir(p)
	if strings.EqualFold(filepath.Base(dir), "server") {
		dir = filepath.Dir(dir)
	}
	if strings.EqualFold(filepath.Base(dir), "bin") {
		home := filepath.Dir(dir)
		if info, err := os.Stat(filepath.Join(home, "bin", platformExeName("java"))); err == nil && !info.IsDir() {
			return home
		}
	}
	return ""
}

func platformMavenCandidates() []string {
	candidates := []string{}
	if runtime.GOOS == "windows" {
		for _, key := range []string{"MAVEN_HOME", "M2_HOME"} {
			if v := strings.TrimSpace(os.Getenv(key)); v != "" {
				candidates = append(candidates, v)
			}
		}
		for _, root := range platformWindowsProgramFiles() {
			candidates = append(candidates, filepath.Join(root, "Apache", "maven"))
		}
		if mvn := platformRun("where", "mvn"); mvn != "" {
			candidates = append(candidates, platformBinParent(mvn))
		}
	} else {
		candidates = append(candidates,
			platformBrewPrefix("maven"),
			platformBrewPrefix("maven@3.9"),
			"/usr/share/maven",
			"/opt/maven",
			"/opt/homebrew/opt/maven",
		)
		if mvn := platformRun("sh", "-c", "command -v mvn"); mvn != "" {
			candidates = append(candidates, platformBinParent(mvn))
		}
	}
	return platformAppendUnique(nil, candidates...)
}

func platformNodeCandidates() []string {
	candidates := []string{}
	if runtime.GOOS == "windows" {
		for _, root := range platformWindowsProgramFiles() {
			candidates = append(candidates, filepath.Join(root, "nodejs"))
		}
		if local := strings.TrimSpace(os.Getenv("LOCALAPPDATA")); local != "" {
			candidates = append(candidates, filepath.Join(local, "Programs", "nodejs"))
		}
		if node := platformRun("where", "node"); node != "" {
			candidates = append(candidates, platformBinParent(node))
		}
	} else {
		candidates = append(candidates,
			platformBrewPrefix("node"),
			platformBrewPrefix("node@20"),
			platformBrewPrefix("node@22"),
			"/usr/local/bin",
			"/opt/homebrew/bin",
			"/usr/bin",
		)
		if node := platformRun("sh", "-c", "command -v node"); node != "" {
			// NodeHome in project-console is the bin directory, not its parent.
			candidates = append(candidates, filepath.Dir(node))
		}
		// Version managers keep binaries in ~/.nvm/versions/node/<v>/bin;
		// glob cannot be checked by os.Stat directly, so list them first.
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			for _, pattern := range []string{
				filepath.Join(home, ".nvm", "versions", "node", "*", "bin"),
				filepath.Join(home, ".volta", "tools", "image", "node", "*", "bin"),
				filepath.Join(home, ".local", "share", "fnm", "node-versions", "*", "installation", "bin"),
			} {
				matches, _ := filepath.Glob(pattern)
				candidates = append(candidates, matches...)
			}
		}
	}
	return platformAppendUnique(nil, candidates...)
}

func findPlatformTomcatHome() string {
	candidates := []string{}
	if home := strings.TrimSpace(os.Getenv("CATALINA_HOME")); home != "" {
		candidates = append(candidates, home)
	}
	if home := strings.TrimSpace(os.Getenv("TOMCAT_HOME")); home != "" {
		candidates = append(candidates, home)
	}
	if runtime.GOOS == "windows" {
		for _, root := range platformWindowsProgramFiles() {
			candidates = append(candidates, filepath.Join(root, "Apache", "Tomcat"))
		}
	} else {
		candidates = append(candidates, platformBrewPrefix("tomcat"), "/usr/share/tomcat", "/opt/tomcat")
	}
	return platformFirstExisting(platformAppendUnique(nil, candidates...), os.Stat)
}

// platformBinParent maps an executable path from `where`/`command -v` to its
// installation root (the parent of bin/ or bin\). Maven on Windows typically
// lives in <home>\bin\mvn.cmd; node lives in <home>\node.exe.
func platformBinParent(exe string) string {
	p := platformNormalizeDir(exe)
	if p == "" {
		return ""
	}
	dir := filepath.Dir(p)
	if strings.EqualFold(filepath.Base(dir), "bin") {
		return filepath.Dir(dir)
	}
	return dir
}

var (
	platformBrewOnce sync.Once
	platformBrewRoot string
)

// platformBrewPrefix derives <brew root>/opt/<formula> from a single
// `brew --prefix` call. Homebrew symlinks every installed formula into opt/,
// and os.Stat later filters out formulae that are not installed. This keeps
// DetectToolchain to one subprocess instead of one per formula.
func platformBrewPrefix(formula string) string {
	if runtime.GOOS == "windows" || formula == "" {
		return ""
	}
	platformBrewOnce.Do(func() {
		if _, err := exec.LookPath("brew"); err != nil {
			return
		}
		platformBrewRoot = platformRun("brew", "--prefix")
	})
	if platformBrewRoot == "" {
		return ""
	}
	return filepath.Join(platformBrewRoot, "opt", formula)
}

// platformWindowsProgramFiles collects both 32/64-bit Program Files roots in
// a stable order, plus the user-local Programs folder.
func platformWindowsProgramFiles() []string {
	roots := []string{}
	for _, key := range []string{"ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"} {
		if v := strings.TrimSpace(os.Getenv(key)); v != "" {
			roots = append(roots, v)
		}
	}
	if len(roots) == 0 {
		roots = []string{`C:\Program Files`, `C:\Program Files (x86)`}
	}
	if runtime.GOOS == "windows" {
		out := make([]string, 0, len(roots)*2)
		for _, root := range roots {
			out = append(out, root)
			if strings.EqualFold(filepath.Base(root), "Local") {
				out = append(out, filepath.Join(root, "Programs"))
			}
		}
		return out
	}
	return roots
}

// platformExeName adds .exe on Windows when probing for a concrete executable.
func platformExeName(name string) string {
	if runtime.GOOS == "windows" && !strings.HasSuffix(strings.ToLower(name), ".exe") {
		return name + ".exe"
	}
	return name
}
