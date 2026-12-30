package console

import (
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
)

// viteLocalPortRE pulls the port Vite actually bound from a console log. When
// the configured port is taken Vite silently moves (2233 → 2234); the log is
// the only source of truth for the port it really listens on. Vite prints
// https:// when the project enables HTTPS, so both schemes are accepted —
// otherwise a TLS project's real port could never be recovered from the log.
var viteLocalPortRE = regexp.MustCompile(`(?m)Local:\s+(https?)://(?:localhost|127\.0\.0\.1|\[::1\]):(\d{2,5})`)

// InspectProject builds the true view of a directory for the galaxy: detected
// type/port plus live status read from the process file this engine wrote at
// launch time. It lets a workspace star show the same truthful data as a
// scanned console project instead of a front-end placeholder.
func InspectProject(dir, runtimeRoot string) (Project, error) {
	p, err := ProjectFromDir(dir)
	if err != nil {
		return p, err
	}
	rd := filepath.Join(runtimeRoot, "runtime", filepath.FromSlash(p.ID))
	// Prefer the port the app really bound, then recorded, then configured.
	// This also recognises an external service: no process.json, but a socket.
	port := 0
	if real, ok := parseRuntimePort(filepath.Join(rd, "console.log")); ok {
		port = real
	}
	info, err := procReadProcess(rd)
	if err == nil && info != nil {
		if info.Port > 0 {
			port = info.Port
		}
	}
	if port == 0 && p.Port != nil {
		port = *p.Port
	}
	alive, showPID, externalMatch := false, 0, false
	since := ""
	if err == nil && info != nil {
		// An npm leader exits after forking vite; the process group may still
		// be alive. Treat a live group as running, not a live leader pid.
		alive = procAlive(info.PID) || !groupDead(info.PID)
		showPID = info.PID
		since = info.StartedAt
	}
	// A dead leader can still leave a child on the port; a service started
	// externally has no process.json at all. Both are reported by the socket.
	if !alive && port > 0 {
		if owners, oerr := PortOwners(port); oerr == nil && len(owners) > 0 {
			showPID = owners[0]
			alive = true
			externalMatch = ProbePortServesProject(dir, port)
			// An externally started service has no recorded start time; the
			// detail page shows "—" for since, which is honest here.
		}
	}
	if alive {
		p.Status = Status{State: StateRunning, Listening: port > 0, Since: since, ExternalMatch: externalMatch}
		p.Status.PID = &showPID
		// On Windows SampleMetrics launches PowerShell CIM per project (1–3s);
		// the detail/logs view polls /console/metrics instead.
		if runtime.GOOS != "windows" {
			if m, merr := SampleMetrics(showPID, p.Type); merr == nil {
				p.Metrics = m
			}
		}
	} else {
		p.Status = Status{State: StateStopped}
	}
	if port > 0 {
		p.Port = &port
		p.URL = projectAccessURL(p, rd, port, externalMatch)
	}
	return p, nil
}

// projectAccessURL keeps the URL scheme in sync with what the dev server
// actually bound. Vite prints "Local: https://..." for TLS projects; for an
// externally started service there is no log, so the socket is probed.
func projectAccessURL(p Project, runtimeDir string, port int, external bool) string {
	scheme := parseRuntimeScheme(filepath.Join(runtimeDir, procLogFile))
	if scheme == "" && external {
		scheme = probePortScheme(port)
	}
	if scheme == "" {
		if i := strings.Index(p.URL, "://"); i > 0 && (p.URL[:i] == "http" || p.URL[:i] == "https") {
			scheme = p.URL[:i]
		} else {
			scheme = "http"
		}
	}
	path := p.ContextPath
	if path == "" || path == "/" {
		path = ""
	} else if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	return scheme + "://127.0.0.1:" + strconv.Itoa(port) + path
}

// InspectWorkspaceChildren finds runnable projects in the direct child
// folders of a workspace root. Many workspaces are a small monorepo — a front
// end, a back end and a client side by side — and each child deserves its own
// star, classified by flavour (frontend/backend/client/uni-app/electron). The
// workspace root itself stays the main star; these orbit around it.
func InspectWorkspaceChildren(root, runtimeRoot string) []Project {
	out := make([]Project, 0)
	root = strings.TrimSpace(root)
	if root == "" {
		return out
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return out
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasPrefix(name, ".") || scanSkipDirs[name] {
			continue
		}
		child := filepath.Join(root, name)
		// Only the child itself is a candidate — nested trees are the console
		// scanner's job. A child is a project when it detects as runnable.
		det := scanDetect(child)
		if !scanRunnable(det.typ) {
			continue
		}
		p, err := InspectProject(child, runtimeRoot)
		if err != nil {
			continue
		}
		p.Source = SourceWorkspace
		p.Group = filepath.Base(root)
		p.WorkspaceRoot = root
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Dir < out[j].Dir })
	return out
}

// viteLocalMatch returns the scheme and port of the last Vite "Local:" URL in
// a console log, so a port conflict or HTTPS dev server is reflected in the UI.
func viteLocalMatch(logPath string) (scheme string, port int, ok bool) {
	body, err := readFileIfExists(logPath)
	if err != nil || len(body) == 0 {
		return "", 0, false
	}
	matches := viteLocalPortRE.FindAllSubmatch(body, -1)
	if len(matches) == 0 {
		return "", 0, false
	}
	last := matches[len(matches)-1]
	port, err = strconv.Atoi(strings.TrimSpace(string(last[2])))
	if err != nil || port < 1 || port > 65535 {
		return "", 0, false
	}
	return string(last[1]), port, true
}

func parseRuntimePort(logPath string) (int, bool) {
	_, port, ok := viteLocalMatch(logPath)
	return port, ok
}

func parseRuntimeScheme(logPath string) string {
	scheme, _, ok := viteLocalMatch(logPath)
	if !ok {
		return ""
	}
	return scheme
}

// launchScheme guesses the scheme from explicit HTTPS flags before the server
// has written its log; InspectProject later reconciles it with the real URL.
func launchScheme(launch procLaunch) string {
	for _, arg := range launch.Args {
		if strings.EqualFold(arg, "--https") {
			return "https"
		}
	}
	for _, env := range launch.Env {
		if strings.HasPrefix(strings.ToUpper(env), "HTTPS=TRUE") {
			return "https"
		}
	}
	return "http"
}
