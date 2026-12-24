package console

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// ExternalService is a process listening on a TCP port from inside a project
// directory. It was started outside the console (a terminal, an IDE, a script),
// so there is no process.json; the galaxy still needs to show it as running.
type ExternalService struct {
	Dir  string
	PID  int
	Port int
}

// DiscoverExternalServices finds processes listening on TCP whose working
// directory looks like a project. Best effort: every probe is bounded and
// unreadable processes are skipped. Only directories under the user's home
// are considered so system daemons never appear on the star map.
func DiscoverExternalServices() []ExternalService {
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	// -Fpcn prints one field per line: p<pid>, c<cmd>, n<endpoint>.
	out, err := exec.CommandContext(ctx, "lsof", "-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn").Output()
	if err != nil {
		return nil
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return nil
	}
	type listener struct {
		pid  int
		port int
	}
	var listeners []listener
	pid := 0
	for line := range strings.SplitSeq(string(out), "\n") {
		if len(line) < 2 {
			continue
		}
		switch line[0] {
		case 'p':
			pid, _ = strconv.Atoi(line[1:])
		case 'n':
			if pid <= 0 || !strings.HasPrefix(line, "n") {
				continue
			}
			// n*:8080 or n127.0.0.1:8080 or n[::1]:8080
			addr := line[1:]
			i := strings.LastIndex(addr, ":")
			if i < 0 {
				continue
			}
			port, err := strconv.Atoi(addr[i+1:])
			if err != nil || port <= 0 {
				continue
			}
			listeners = append(listeners, listener{pid: pid, port: port})
		}
	}
	seen := map[string]bool{}
	var services []ExternalService
	for _, l := range listeners {
		cwd, err := processWorkingDir(ctx, l.pid)
		if err != nil || cwd == "" || !strings.HasPrefix(cwd, home+string(os.PathSeparator)) {
			continue
		}
		if seen[cwd] {
			continue
		}
		if !looksLikeProject(cwd) {
			continue
		}
		seen[cwd] = true
		services = append(services, ExternalService{Dir: cwd, PID: l.pid, Port: l.port})
	}
	return services
}

// processWorkingDir reads a process's cwd with lsof (macOS/BSD). Linux uses
// /proc, handled by the caller's platform through the same command when lsof
// is available.
func processWorkingDir(ctx context.Context, pid int) (string, error) {
	out, err := exec.CommandContext(ctx, "lsof", "-a", "-p", strconv.Itoa(pid), "-d", "cwd", "-Fn").Output()
	if err != nil {
		return "", err
	}
	for line := range strings.SplitSeq(string(out), "\n") {
		if strings.HasPrefix(line, "n") {
			return strings.TrimSpace(line[1:]), nil
		}
	}
	return "", nil
}

// looksLikeProject reports whether a directory has a build manifest, so a
// process whose cwd is a log folder or a data folder does not become a star.
func looksLikeProject(dir string) bool {
	for _, name := range []string{"pom.xml", "build.gradle", "package.json", "go.mod", "Cargo.toml", "requirements.txt", "pyproject.toml", "vite.config.ts", "vite.config.js"} {
		if st, err := os.Stat(filepath.Join(dir, name)); err == nil && !st.IsDir() {
			return true
		}
	}
	return false
}
