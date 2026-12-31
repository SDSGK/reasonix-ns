package serve

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"reasonix/internal/frontend/console"
)

// This file exposes the console (project-launching) capability to the desktop
// window and to paired phones. It defines its own runtime interface and
// routes; DeviceGate establishes trust before a request reaches these handlers.

const (
	codeConsoleNoRuntime  = "console.unavailable"
	codeConsoleNoProject  = "console.project_not_found"
	codeConsoleConfirm    = "console.confirm_required"
	codeConsoleBadAction  = "console.bad_action"
	codeConsoleActionFail = "console.action_failed"
)

// ConsoleAccess says who reached a console route: the desktop host, or a
// paired phone identified by its device id.
type ConsoleAccess struct {
	Host     bool
	DeviceID string
}

// consoleAccessOf reads the DeviceGate mark. A request without a device id came
// through the host's own boundary.
func consoleAccessOf(r *http.Request) ConsoleAccess {
	if id, ok := DeviceOf(r.Context()); ok && id != "" {
		return ConsoleAccess{DeviceID: id}
	}
	return ConsoleAccess{Host: true}
}

// ConsoleRuntime is the capability set the console routes need, injected by
// the host at assembly time. Keeping it an interface makes these routes
// testable without launching real Java/Vite processes.
type ConsoleRuntime interface {
	Projects() ([]console.Project, []string)
	Start(id string) error
	StartPath(dir string) error
	Stop(id string) error
	StopPath(dir string) error
	Restart(id string) error
	RestartPath(dir string) error
}

// ConsoleRoutes serves project status and start/stop/restart to the window and
// to paired devices. Writes from a device require an explicit confirm flag and
// are recorded in an on-disk audit log.
type ConsoleRoutes struct {
	runtime ConsoleRuntime
	audit   *consoleAuditLog
}

// NewConsoleRoutes builds routes with an audit log under dir. dir is the
// console store root; an empty dir disables auditing (used in tests that do
// not care about it).
func NewConsoleRoutes(runtime ConsoleRuntime, dir string) *ConsoleRoutes {
	c := &ConsoleRoutes{runtime: runtime}
	if strings.TrimSpace(dir) != "" {
		c.audit = &consoleAuditLog{dir: dir}
	}
	return c
}

// Register attaches the console routes to mux. E3 calls this from the shared
// routes.go; no shared file is modified here.
func (c *ConsoleRoutes) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /console/projects", c.listProjects)
	// Project ids contain a slash (folderId/rel), so the id must be the final
	// multi-segment wildcard. A single {id} segment would 404 on every real id.
	mux.HandleFunc("POST /console/projects/start/{id...}", c.start)
	mux.HandleFunc("POST /console/projects/stop/{id...}", c.stop)
	mux.HandleFunc("POST /console/projects/restart/{id...}", c.restart)
	mux.HandleFunc("POST /console/projects/build/{id...}", c.build)
	mux.HandleFunc("POST /console/launch", c.launchByPath)
	mux.HandleFunc("POST /console/recall", c.stopByPath)
	mux.HandleFunc("POST /console/restart-path", c.restartByPath)
	// The tail endpoint takes the file path as a query parameter, so it must be
	// registered before the /logs/{id...} catch-all (which would swallow
	// "tail" as a project id) and must not require a path segment.
	mux.HandleFunc("GET /console/logs/tail", c.logTail)
	mux.HandleFunc("GET /console/logs/{id...}", c.logSources)
	mux.HandleFunc("POST /console/ping/{id...}", c.ping)
	mux.HandleFunc("GET /console/metrics/{id...}", c.metrics)
	mux.HandleFunc("POST /console/sync/{id...}", c.syncHot)
	mux.HandleFunc("POST /console/folders/preview", c.previewFolder)
	mux.HandleFunc("POST /console/inspect", c.inspectPaths)
	mux.HandleFunc("GET /console/external", c.externalServices)
	mux.HandleFunc("GET /console/jobs", c.jobs)
	mux.HandleFunc("GET /console/settings", c.getSettings)
	mux.HandleFunc("PUT /console/settings", c.putSettings)
	mux.HandleFunc("GET /console/config/{id...}", c.getProjectConfig)
	mux.HandleFunc("PUT /console/config/{id...}", c.putProjectConfig)
	mux.HandleFunc("GET /console/quick-commands", c.getQuickCommands)
	mux.HandleFunc("PUT /console/quick-commands", c.putQuickCommands)
	mux.HandleFunc("PUT /console/workspace-roots", c.putWorkspaceRoots)
	mux.HandleFunc("GET /console/toolchain", c.toolchain)
	mux.HandleFunc("GET /console/events", c.events)
}

// consoleSettingsPort is the optional half a runtime may implement so the
// settings/toolchain/build surfaces work. A runtime that only launches
// projects still passes the core tests and serves the primary routes.
type consoleSettingsPort interface {
	Settings() (console.Settings, error)
	SaveSettings(console.Settings) error
	Toolchain() console.Toolchain
	Build(id string) error
}

// The three path-based lifecycle routes share one handler: they all take a
// directory, apply device confirmation/audit, and call a runtime action.
func (c *ConsoleRoutes) launchByPath(w http.ResponseWriter, r *http.Request) {
	c.pathAction(w, r, "launch", func(rt ConsoleRuntime, dir string) error { return rt.StartPath(dir) })
}
func (c *ConsoleRoutes) stopByPath(w http.ResponseWriter, r *http.Request) {
	c.pathAction(w, r, "recall", func(rt ConsoleRuntime, dir string) error { return rt.StopPath(dir) })
}
func (c *ConsoleRoutes) restartByPath(w http.ResponseWriter, r *http.Request) {
	c.pathAction(w, r, "restart", func(rt ConsoleRuntime, dir string) error { return rt.RestartPath(dir) })
}

func (c *ConsoleRoutes) pathAction(w http.ResponseWriter, r *http.Request, action string, run func(ConsoleRuntime, string) error) {
	if !c.requireRuntime(w) {
		return
	}
	access := consoleAccessOf(r)
	defer r.Body.Close()
	var body struct {
		Path    string `json:"path"`
		Confirm bool   `json:"confirm"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&body); err != nil || strings.TrimSpace(body.Path) == "" {
		missingField(w, "path")
		return
	}
	if access.DeviceID != "" && !body.Confirm {
		refuse(w, http.StatusBadRequest, codeConsoleConfirm, "a paired device must confirm a "+action, nil)
		return
	}
	err := run(c.runtime, body.Path)
	result := "ok"
	status := http.StatusOK
	if err != nil {
		result = "failed: " + err.Error()
		status = http.StatusConflict
	}
	if c.audit != nil {
		_ = c.audit.record(access.DeviceID, action, body.Path, result)
	}
	if err != nil {
		refuse(w, status, codeConsoleActionFail, err.Error(), map[string]any{"path": body.Path, "action": action})
		return
	}
	writeJSON(w, struct {
		OK bool `json:"ok"`
	}{OK: true})
}

func (c *ConsoleRoutes) build(w http.ResponseWriter, r *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	port, ok := c.runtime.(consoleSettingsPort)
	if !ok {
		refuse(w, http.StatusNotImplemented, codeConsoleNoRuntime, "this console has no build surface", nil)
		return
	}
	access := consoleAccessOf(r)
	if access.DeviceID != "" {
		var body struct {
			Confirm bool `json:"confirm"`
		}
		_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&body)
		if !body.Confirm {
			refuse(w, http.StatusBadRequest, codeConsoleConfirm, "a paired device must confirm a build", nil)
			return
		}
	}
	id := r.PathValue("id")
	if err := port.Build(id); err != nil {
		refuse(w, http.StatusConflict, codeConsoleActionFail, err.Error(), map[string]any{"project": id, "action": "build"})
		return
	}
	if c.audit != nil {
		_ = c.audit.record(access.DeviceID, "build", id, "ok")
	}
	writeJSON(w, struct {
		OK bool `json:"ok"`
	}{OK: true})
}

func (c *ConsoleRoutes) getSettings(w http.ResponseWriter, _ *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	port, ok := c.runtime.(consoleSettingsPort)
	if !ok {
		refuse(w, http.StatusNotImplemented, codeConsoleNoRuntime, "this console has no settings surface", nil)
		return
	}
	set, err := port.Settings()
	if err != nil {
		refuse(w, http.StatusInternalServerError, codeConsoleActionFail, err.Error(), nil)
		return
	}
	writeJSON(w, struct {
		Settings console.Settings `json:"settings"`
	}{Settings: set})
}

func (c *ConsoleRoutes) putSettings(w http.ResponseWriter, r *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	port, ok := c.runtime.(consoleSettingsPort)
	if !ok || consoleAccessOf(r).DeviceID != "" {
		// Settings belong to the window; a paired phone never edits the
		// machine's toolchain configuration.
		refuse(w, http.StatusNotFound, codeDeviceHostOnly, "settings are window-only", nil)
		return
	}
	defer r.Body.Close()
	var set console.Settings
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&set); err != nil {
		badBody(w)
		return
	}
	if err := port.SaveSettings(set); err != nil {
		refuse(w, http.StatusBadRequest, codeConsoleActionFail, err.Error(), nil)
		return
	}
	writeJSON(w, struct {
		Settings console.Settings `json:"settings"`
	}{Settings: set})
}

func (c *ConsoleRoutes) toolchain(w http.ResponseWriter, r *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	port, ok := c.runtime.(consoleSettingsPort)
	if !ok {
		refuse(w, http.StatusNotImplemented, codeConsoleNoRuntime, "this console has no toolchain surface", nil)
		return
	}
	writeJSON(w, port.Toolchain())
}

// events is a lightweight SSE of lifecycle announcements. Project state is
// also polled by the galaxy page; this feed is the push supplement.
func (c *ConsoleRoutes) events(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		refuse(w, http.StatusInternalServerError, codeConsoleNoRuntime, "streaming unsupported", nil)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	writeConsoleSSE(w, "message", map[string]any{"kind": "hello"})
	flusher.Flush()
	<-r.Context().Done()
}

func writeConsoleSSE(w http.ResponseWriter, event string, data any) {
	body, err := json.Marshal(data)
	if err != nil {
		return
	}
	_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, body)
}

func (c *ConsoleRoutes) requireRuntime(w http.ResponseWriter) bool {
	if c.runtime == nil {
		refuse(w, http.StatusServiceUnavailable, codeConsoleNoRuntime,
			"console is not enabled in this window", nil)
		return false
	}
	return true
}

func (c *ConsoleRoutes) listProjects(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !c.requireRuntime(w) {
		return
	}
	projects, warnings := c.runtime.Projects()
	writeJSON(w, console.ProjectsView{Projects: projects, Warnings: warnings, JobCounts: map[string]int{}})
}

func (c *ConsoleRoutes) jobs(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !c.requireRuntime(w) {
		return
	}
	// A runtime that implements job listing exposes it; otherwise an empty
	// ledger is a valid answer (no jobs have run yet).
	type jobLister interface {
		Jobs() []console.Job
	}
	if lister, ok := c.runtime.(jobLister); ok {
		writeJSON(w, struct {
			Jobs []console.Job `json:"jobs"`
		}{Jobs: lister.Jobs()})
		return
	}
	writeJSON(w, struct {
		Jobs []console.Job `json:"jobs"`
	}{Jobs: []console.Job{}})
}

func (c *ConsoleRoutes) start(w http.ResponseWriter, r *http.Request) {
	c.act(w, r, "start")
}

func (c *ConsoleRoutes) stop(w http.ResponseWriter, r *http.Request) {
	c.act(w, r, "stop")
}

func (c *ConsoleRoutes) restart(w http.ResponseWriter, r *http.Request) {
	c.act(w, r, "restart")
}

// act performs one lifecycle action after applying device confirmation and
// audit rules. Only paired devices (never the host) must send confirm:true:
// the window already has the project selected in front of the person.
func (c *ConsoleRoutes) act(w http.ResponseWriter, r *http.Request, action string) {
	if !c.requireRuntime(w) {
		return
	}
	access := consoleAccessOf(r)
	projectID := r.PathValue("id")
	if access.DeviceID != "" {
		var body struct {
			Confirm bool `json:"confirm"`
		}
		_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&body)
		if !body.Confirm {
			refuse(w, http.StatusBadRequest, codeConsoleConfirm,
				"a paired device must confirm a lifecycle action", nil)
			return
		}
	}

	var err error
	switch action {
	case "start":
		err = c.runtime.Start(projectID)
	case "stop":
		err = c.runtime.Stop(projectID)
	case "restart":
		err = c.runtime.Restart(projectID)
	default:
		refuse(w, http.StatusBadRequest, codeConsoleBadAction, "unknown console action", map[string]any{"action": action})
		return
	}

	result := "ok"
	status := http.StatusOK
	if err != nil {
		result = "failed: " + err.Error()
		status = http.StatusConflict
	}
	if c.audit != nil {
		_ = c.audit.record(access.DeviceID, action, projectID, result)
	}
	if err != nil {
		refuse(w, status, codeConsoleActionFail, err.Error(), map[string]any{"project": projectID, "action": action})
		return
	}
	writeJSON(w, struct {
		OK      bool   `json:"ok"`
		Project string `json:"project"`
		Action  string `json:"action"`
	}{OK: true, Project: projectID, Action: action})
}

// consoleAuditEntry is one persisted lifecycle decision. A blank deviceId is
// the desktop window; a paired phone records its device id.
type consoleAuditEntry struct {
	At       string `json:"at"`
	DeviceID string `json:"deviceId,omitempty"`
	Action   string `json:"action"`
	Project  string `json:"project"`
	Result   string `json:"result"`
}

// consoleAuditLog appends audit entries to <dir>/console-audit.jsonl.
type consoleAuditLog struct {
	mu  sync.Mutex
	dir string
}

func (a *consoleAuditLog) record(deviceID, action, projectID, result string) error {
	entry := consoleAuditEntry{
		At:       time.Now().UTC().Format(time.RFC3339),
		DeviceID: deviceID,
		Action:   action,
		Project:  projectID,
		Result:   result,
	}
	body, err := json.Marshal(entry)
	if err != nil {
		return err
	}
	body = append(body, '\n')
	a.mu.Lock()
	defer a.mu.Unlock()
	if err := os.MkdirAll(a.dir, 0o700); err != nil {
		return err
	}
	path := filepath.Join(a.dir, "console-audit.jsonl")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return fmt.Errorf("console audit: open: %w", err)
	}
	defer f.Close()
	_, err = f.Write(body)
	return err
}
