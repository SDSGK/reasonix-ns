package serve

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"reasonix/internal/frontend/console"
)

// consoleInspect is the read/inspect half of a runtime. The window's runtime
// implements it; lightweight test doubles may not, and those routes answer 501.
type consoleInspect interface {
	Logs(id string) ([]console.LogSource, error)
	Probe(id string) (bool, error)
	Metrics(id string) (*console.Metrics, error)
	SyncHot(id string) error
}

func inspector(c *ConsoleRoutes, w http.ResponseWriter) consoleInspect {
	if !c.requireRuntime(w) {
		return nil
	}
	insp, ok := c.runtime.(consoleInspect)
	if !ok {
		refuse(w, http.StatusNotImplemented, codeConsoleNoRuntime, "this console has no inspect surface", nil)
		return nil
	}
	return insp
}

func (c *ConsoleRoutes) logSources(w http.ResponseWriter, r *http.Request) {
	insp := inspector(c, w)
	if insp == nil {
		return
	}
	srcs, err := insp.Logs(r.PathValue("id"))
	if err != nil {
		refuse(w, http.StatusNotFound, codeConsoleNoProject, err.Error(), nil)
		return
	}
	writeJSON(w, struct {
		Sources []console.LogSource `json:"sources"`
	}{Sources: srcs})
}

// externalServices lists processes listening on TCP from inside a project
// directory. They were started outside the console, so the galaxy discovers
// them here rather than through process.json.
func (c *ConsoleRoutes) externalServices(w http.ResponseWriter, r *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	writeJSON(w, struct {
		Services []console.ExternalService `json:"services"`
	}{Services: console.DiscoverExternalServices()})
}

func (c *ConsoleRoutes) logTail(w http.ResponseWriter, r *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	path := r.URL.Query().Get("path")
	if strings.TrimSpace(path) == "" {
		missingField(w, "path")
		return
	}
	lines, _ := strconv.Atoi(r.URL.Query().Get("lines"))
	if lines <= 0 {
		lines = 300
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	_, _ = w.Write([]byte(console.TailLog(path, lines)))
}

func (c *ConsoleRoutes) ping(w http.ResponseWriter, r *http.Request) {
	insp := inspector(c, w)
	if insp == nil {
		return
	}
	ok, err := insp.Probe(r.PathValue("id"))
	if err != nil {
		refuse(w, http.StatusConflict, codeConsoleActionFail, err.Error(), nil)
		return
	}
	writeJSON(w, struct {
		OK bool `json:"ok"`
	}{OK: ok})
}

func (c *ConsoleRoutes) metrics(w http.ResponseWriter, r *http.Request) {
	insp := inspector(c, w)
	if insp == nil {
		return
	}
	m, err := insp.Metrics(r.PathValue("id"))
	if err != nil {
		refuse(w, http.StatusConflict, codeConsoleActionFail, err.Error(), nil)
		return
	}
	writeJSON(w, m)
}

func (c *ConsoleRoutes) syncHot(w http.ResponseWriter, r *http.Request) {
	insp := inspector(c, w)
	if insp == nil {
		return
	}
	if err := insp.SyncHot(r.PathValue("id")); err != nil {
		refuse(w, http.StatusConflict, codeConsoleActionFail, err.Error(), nil)
		return
	}
	writeJSON(w, struct {
		OK bool `json:"ok"`
	}{OK: true})
}

// consoleInspectDirs exposes real per-directory views so workspace stars can
// show the detected type, port and live process status from process.json.
type consoleInspectDirs interface {
	InspectDirs(dirs []string) []console.Project
}

func (c *ConsoleRoutes) inspectPaths(w http.ResponseWriter, r *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	insp, ok := c.runtime.(consoleInspectDirs)
	if !ok {
		refuse(w, http.StatusNotImplemented, codeConsoleNoRuntime, "this console has no inspect surface", nil)
		return
	}
	defer r.Body.Close()
	var body struct {
		Paths []string `json:"paths"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&body); err != nil {
		badBody(w)
		return
	}
	writeJSON(w, struct {
		Projects []console.Project `json:"projects"`
	}{Projects: insp.InspectDirs(body.Paths)})
}

// consoleConfigPort exposes per-project config persistence (projects.json).
type consoleConfigPort interface {
	ProjectConfig(id string) (console.ProjectConfig, error)
	SaveProjectConfig(id string, cfg console.ProjectConfig) error
}

// consoleQuickCommandsPort exposes the quick-command mirror the desktop syncs
// here so the model can read them as launch reference.
type consoleQuickCommandsPort interface {
	SaveQuickCommands(cmds map[string][]console.QuickCommand) error
	LoadQuickCommands() (map[string][]console.QuickCommand, error)
}

// consoleWorkspaceRootsPort exposes the workspace list the desktop syncs so
// the model's galaxy op=list can include workspace stars (not just scanned
// console projects).
type consoleWorkspaceRootsPort interface {
	SaveWorkspaceRoots(roots []string) error
}

// putWorkspaceRoots receives the desktop's workspace roots. Window-only write.
func (c *ConsoleRoutes) putWorkspaceRoots(w http.ResponseWriter, r *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	port, ok := c.runtime.(consoleWorkspaceRootsPort)
	if !ok || consoleAccessOf(r).DeviceID != "" {
		refuse(w, http.StatusNotFound, codeDeviceHostOnly, "workspace roots are window-only", nil)
		return
	}
	defer r.Body.Close()
	var roots []string
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&roots); err != nil {
		badBody(w)
		return
	}
	if err := port.SaveWorkspaceRoots(roots); err != nil {
		refuse(w, http.StatusBadRequest, codeConsoleActionFail, err.Error(), nil)
		return
	}
	writeJSON(w, struct {
		OK bool `json:"ok"`
	}{OK: true})
}

// getQuickCommands returns the quick-command table so the desktop window can
// pick up commands the model created or edited through quick_command_manage.
// Window-only read, like the write.
func (c *ConsoleRoutes) getQuickCommands(w http.ResponseWriter, r *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	port, ok := c.runtime.(consoleQuickCommandsPort)
	if !ok || consoleAccessOf(r).DeviceID != "" {
		refuse(w, http.StatusNotFound, codeDeviceHostOnly, "quick commands are window-only", nil)
		return
	}
	cmds, err := port.LoadQuickCommands()
	if err != nil {
		refuse(w, http.StatusBadRequest, codeConsoleActionFail, err.Error(), nil)
		return
	}
	if cmds == nil {
		cmds = map[string][]console.QuickCommand{}
	}
	writeJSON(w, cmds)
}

// putQuickCommands receives the browser's quick-command table (keyed by
// workspace root) and stores it read-only for the model. Window-only write.
func (c *ConsoleRoutes) putQuickCommands(w http.ResponseWriter, r *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	port, ok := c.runtime.(consoleQuickCommandsPort)
	if !ok || consoleAccessOf(r).DeviceID != "" {
		refuse(w, http.StatusNotFound, codeDeviceHostOnly, "quick commands are window-only", nil)
		return
	}
	defer r.Body.Close()
	var cmds map[string][]console.QuickCommand
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&cmds); err != nil {
		badBody(w)
		return
	}
	if err := port.SaveQuickCommands(cmds); err != nil {
		refuse(w, http.StatusBadRequest, codeConsoleActionFail, err.Error(), nil)
		return
	}
	writeJSON(w, struct {
		OK bool `json:"ok"`
	}{OK: true})
}

// putProjectConfig saves one project's run overrides. Window-only.
// getProjectConfig returns one star's saved overrides, if any, so the detail
// page can show inherited defaults alongside per-project choices.
func (c *ConsoleRoutes) getProjectConfig(w http.ResponseWriter, r *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	port, ok := c.runtime.(consoleConfigPort)
	if !ok || consoleAccessOf(r).DeviceID != "" {
		refuse(w, http.StatusNotFound, codeDeviceHostOnly, "project config is window-only", nil)
		return
	}
	cfg, err := port.ProjectConfig(r.PathValue("id"))
	if err != nil {
		refuse(w, http.StatusBadRequest, codeConsoleActionFail, err.Error(), nil)
		return
	}
	writeJSON(w, cfg)
}

func (c *ConsoleRoutes) putProjectConfig(w http.ResponseWriter, r *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	port, ok := c.runtime.(consoleConfigPort)
	if !ok || consoleAccessOf(r).DeviceID != "" {
		refuse(w, http.StatusNotFound, codeDeviceHostOnly, "project config is window-only", nil)
		return
	}
	defer r.Body.Close()
	var cfg console.ProjectConfig
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&cfg); err != nil {
		badBody(w)
		return
	}
	if err := port.SaveProjectConfig(r.PathValue("id"), cfg); err != nil {
		refuse(w, http.StatusBadRequest, codeConsoleActionFail, err.Error(), nil)
		return
	}
	writeJSON(w, struct {
		OK bool `json:"ok"`
	}{OK: true})
}

// previewFolder scans a directory without changing saved settings, so the
// settings form can show what adding a folder would discover.
func (c *ConsoleRoutes) previewFolder(w http.ResponseWriter, r *http.Request) {
	if !c.requireRuntime(w) {
		return
	}
	defer r.Body.Close()
	var body struct {
		Path string `json:"path"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&body); err != nil || strings.TrimSpace(body.Path) == "" {
		missingField(w, "path")
		return
	}
	probe := console.DefaultSettings()
	probe.Folders = []console.Folder{{ID: "preview", Name: "preview", Path: body.Path, Enabled: true}}
	projects, warnings := console.ScanProjects(probe, nil, nil, nil)
	type item struct {
		Name string `json:"name"`
		Rel  string `json:"rel"`
		Type string `json:"type"`
	}
	items := make([]item, 0, len(projects))
	for _, p := range projects {
		items = append(items, item{Name: p.Name, Rel: p.Rel, Type: string(p.Type)})
	}
	writeJSON(w, struct {
		Path     string   `json:"path"`
		Count    int      `json:"count"`
		Projects []item   `json:"projects"`
		Warnings []string `json:"warnings,omitempty"`
	}{Path: body.Path, Count: len(items), Projects: items, Warnings: warnings})
}
