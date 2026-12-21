package console

import (
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// viteLocalPortRE pulls the port Vite actually bound from a console log. When
// the configured port is taken Vite silently moves (2233 → 2234); the log is
// the only source of truth for the port it really listens on.
var viteLocalPortRE = regexp.MustCompile(`(?m)Local:\s+http://(?:localhost|127\.0\.0\.1|\[::1\]):(\d{2,5})`)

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
	info, err := procReadProcess(rd)
	if err == nil && info != nil {
		// An npm leader exits after forking vite; the process group may still
		// be alive. Treat a live group as running, not a live leader pid.
		alive := procAlive(info.PID) || !groupDead(info.PID)
		port := info.Port
		if real, ok := parseRuntimePort(filepath.Join(rd, "console.log")); ok {
			port = real // what Vite really bound after any port conflict
		} else if port == 0 && p.Port != nil {
			port = *p.Port
		}
		state := StateStopped
		if alive {
			state = StateRunning
		}
		showPID := info.PID
		if !alive && port > 0 {
			// The leader is dead but a child owns the port: report the real pid.
			if owners, oerr := PortOwners(port); oerr == nil && len(owners) > 0 {
				showPID = owners[0]
				alive = true
				state = StateRunning
			}
		}
		p.Status = Status{State: state, Listening: alive && port > 0, Since: info.StartedAt}
		if alive {
			p.Status.PID = &showPID
		}
		if port > 0 {
			p.Port = &port
		}
		if state == StateRunning {
			if m, merr := SampleMetrics(showPID, p.Type); merr == nil {
				p.Metrics = m
			}
		}
	}
	return p, nil
}

// parseRuntimePort reads the last Vite "Local:" URL from a console log, so a
// port conflict that moved 2233 → 2234 is reflected in the UI.
func parseRuntimePort(logPath string) (int, bool) {
	body, err := readFileIfExists(logPath)
	if err != nil || len(body) == 0 {
		return 0, false
	}
	matches := viteLocalPortRE.FindAllSubmatch(body, -1)
	if len(matches) == 0 {
		return 0, false
	}
	last := matches[len(matches)-1][1]
	port, err := strconv.Atoi(strings.TrimSpace(string(last)))
	if err != nil || port < 1 || port > 65535 {
		return 0, false
	}
	return port, true
}
