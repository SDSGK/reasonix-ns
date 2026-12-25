package console

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ExternalService is a process listening on a TCP port from inside a project
// directory. It was started outside the console (a terminal, an IDE, a script),
// so there is no process.json; the galaxy still needs to show it as running.
// Dir is the listening PID's cwd, which is the authoritative owner of Port.
type ExternalService struct {
	Dir  string
	PID  int
	Port int
}

const (
	externalProbeTimeout = 1500 * time.Millisecond
	externalCacheTTL     = 600 * time.Millisecond
	externalMaxWorkers   = 12
)

type externalListener struct {
	pid  int
	port int
}

// externalProbe injects the two lsof probes so tests can exercise attribution
// and concurrency without spawning real processes.
type externalProbe struct {
	listeners func(context.Context) ([]byte, error)
	cwd       func(context.Context, int) (string, error)
	home      string
	workers   int
}

var (
	externalCacheMu  sync.Mutex
	externalCached   []ExternalService
	externalCachedAt time.Time
)

// DiscoverExternalServices finds processes listening on TCP whose working
// directory looks like a project. Best effort: every probe is bounded and
// unreadable processes are skipped. Only directories under the user's home
// are considered so system daemons never appear on the star map.
// A short cache absorbs event-driven reload bursts without outliving a poll.
func DiscoverExternalServices() []ExternalService {
	externalCacheMu.Lock()
	if externalCachedAt.IsZero() || time.Since(externalCachedAt) > externalCacheTTL {
		externalCacheMu.Unlock()
		services := discoverExternalServices(externalProbe{
			listeners: func(ctx context.Context) ([]byte, error) {
				return exec.CommandContext(ctx, "lsof", "-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn").Output()
			},
			cwd:     processWorkingDir,
			workers: externalMaxWorkers,
		})
		externalCacheMu.Lock()
		externalCached = services
		externalCachedAt = time.Now()
	}
	out := externalCached
	externalCacheMu.Unlock()
	return append([]ExternalService(nil), out...)
}

func discoverExternalServices(probe externalProbe) []ExternalService {
	if probe.listeners == nil || probe.cwd == nil {
		return nil
	}
	home := probe.home
	if home == "" {
		var err error
		home, err = os.UserHomeDir()
		if err != nil || home == "" {
			return nil
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), externalProbeTimeout)
	defer cancel()
	out, err := probe.listeners(ctx)
	if err != nil {
		return nil
	}
	listeners := parseExternalListeners(out)
	if len(listeners) == 0 {
		return nil
	}
	pids := make([]int, 0, len(listeners))
	pidSeen := map[int]bool{}
	for _, l := range listeners {
		if !pidSeen[l.pid] {
			pidSeen[l.pid] = true
			pids = append(pids, l.pid)
		}
	}
	cwds := make(map[int]string, len(pids))
	var mu sync.Mutex
	workers := probe.workers
	if workers <= 0 || workers > len(pids) {
		workers = len(pids)
	}
	sem := make(chan struct{}, workers)
	var wg sync.WaitGroup
	for _, pid := range pids {
		wg.Add(1)
		sem <- struct{}{}
		go func(pid int) {
			defer wg.Done()
			defer func() { <-sem }()
			cwd, err := probe.cwd(ctx, pid)
			if err == nil && cwd != "" {
				mu.Lock()
				cwds[pid] = cwd
				mu.Unlock()
			}
		}(pid)
	}
	wg.Wait()

	seen := map[string]bool{}
	services := make([]ExternalService, 0)
	for _, l := range listeners {
		cwd := cwds[l.pid]
		if cwd == "" || !strings.HasPrefix(cwd, home+string(os.PathSeparator)) || seen[cwd] {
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

// parseExternalListeners reads lsof -Fpcn output into unique (pid, port) pairs.
func parseExternalListeners(out []byte) []externalListener {
	var listeners []externalListener
	seen := map[externalListener]bool{}
	pid := 0
	for line := range strings.SplitSeq(string(out), "\n") {
		if len(line) < 2 {
			continue
		}
		switch line[0] {
		case 'p':
			pid, _ = strconv.Atoi(line[1:])
		case 'n':
			if pid <= 0 {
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
			l := externalListener{pid: pid, port: port}
			if !seen[l] {
				seen[l] = true
				listeners = append(listeners, l)
			}
		}
	}
	return listeners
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
