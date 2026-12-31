package serve

import (
	"fmt"
	"path/filepath"
	"strings"
	"sync"

	"reasonix/internal/contract/config"
	"reasonix/internal/contract/tool"
	"reasonix/internal/frontend/console"
)

// kernelConsoleRuntime adapts the console package to ConsoleRoutes. It is
// assembled by the host; a window without a state root has no runtime and the
// routes answer 503 rather than crashing.
type kernelConsoleRuntime struct {
	store *console.Store
	root  string
	// quickMu serialises read-modify-write of the quick-command table between
	// the window's whole-table sync and the model's per-workspace edits.
	quickMu sync.Mutex
	// workspaceDirs maps a workspace star's id back to its directory for
	// log/metric/start actions. Guarded because InspectDirs rewrites it
	// concurrently while the window polls directories.
	workspaceDirsMu sync.RWMutex
	workspaceDirs   map[string]string
}

func newKernelConsoleRuntime() ConsoleRuntime {
	base := config.MemoryUserDir()
	if strings.TrimSpace(base) == "" {
		return nil
	}
	root := filepath.Join(base, "console")
	store, err := console.NewStore(root)
	if err != nil {
		return nil
	}
	// StopProject has no dir parameter; it finds process.json through this root.
	console.SetProcessRuntimeRoot(root)
	return &kernelConsoleRuntime{store: store, root: root, workspaceDirs: map[string]string{}}
}

func (k *kernelConsoleRuntime) Projects() ([]console.Project, []string) {
	settings, err := k.settings()
	if err != nil {
		return nil, []string{"console settings: " + err.Error()}
	}
	cfgs, err := k.store.LoadProjects()
	if err != nil {
		return nil, []string{"console projects: " + err.Error()}
	}
	usage, err := k.store.LoadUsage()
	if err != nil {
		return nil, []string{"console usage: " + err.Error()}
	}
	return console.ScanProjects(settings, cfgs, usage, nil)
}

func (k *kernelConsoleRuntime) find(id string) (console.Project, console.Settings, string, error) {
	projects, _ := k.Projects()
	for _, p := range projects {
		if p.ID == id {
			settings, err := k.settings()
			if err != nil {
				return p, settings, "", err
			}
			// jobsProjectDir joins the runtime base with the id; pass the base.
			base, err := k.store.RuntimeBase()
			if err != nil {
				return p, settings, "", err
			}
			return p, settings, base, nil
		}
	}
	return console.Project{}, console.Settings{}, "", fmt.Errorf("no such project: %s", id)
}

// resolveByID finds either a console-scanned project or a workspace star whose
// id→dir was recorded by InspectDirs. Metrics, logs and probes all need this
// fallback: workspace stars are not in the console scan list.
func (k *kernelConsoleRuntime) resolveByID(id string) (console.Project, error) {
	if p, _, _, err := k.find(id); err == nil {
		return p, nil
	}
	k.workspaceDirsMu.RLock()
	dir, ok := k.workspaceDirs[id]
	k.workspaceDirsMu.RUnlock()
	if !ok {
		return console.Project{}, fmt.Errorf("no such project: %s", id)
	}
	settings, err := k.settings()
	if err != nil {
		return console.Project{}, err
	}
	return k.workspaceProject(dir, settings)
}

func (k *kernelConsoleRuntime) Start(id string) error {
	p, settings, rd, err := k.find(id)
	if err != nil {
		return err
	}
	res, err := console.SmartStart(p, settings, rd)
	if err != nil {
		return err
	}
	if !res.OK {
		return fmt.Errorf("start did not succeed for %s", id)
	}
	return nil
}

// workspaceProject builds a workspace project with the overrides the person
// saved in the galaxy. The console scan applies these in ScanProjects; a
// directory-based star skips that path, so it must load them here or the
// pre-launch command (nvm, venv, …) is lost and the service cannot start.
func (k *kernelConsoleRuntime) workspaceProject(dir string, settings console.Settings) (console.Project, error) {
	p, err := console.ProjectFromDir(dir)
	if err != nil {
		return p, err
	}
	cfgs, err := k.store.LoadProjects()
	if err != nil {
		return p, err
	}
	if cfg, ok := cfgs[p.ID]; ok {
		console.ApplyProjectConfig(&p, cfg, settings)
	}
	return p, nil
}

func (k *kernelConsoleRuntime) StartPath(dir string) error {
	settings, err := k.settings()
	if err != nil {
		return err
	}
	p, err := k.workspaceProject(dir, settings)
	if err != nil {
		return err
	}
	if !p.Runnable {
		return fmt.Errorf("no runnable project found at %s", dir)
	}
	base, err := k.store.RuntimeBase()
	if err != nil {
		return err
	}
	res, err := console.SmartStart(p, settings, base)
	if err != nil {
		return err
	}
	if !res.OK {
		return fmt.Errorf("start did not succeed for %s", dir)
	}
	return nil
}

// StartPathWithScript starts a workspace project with a specific package.json
// dev script (dev / dev:test / dev:prod). It is StartPath with the chosen
// script overriding Web.DevScript for this launch only.
func (k *kernelConsoleRuntime) StartPathWithScript(dir, script string) error {
	settings, err := k.settings()
	if err != nil {
		return err
	}
	p, err := k.workspaceProject(dir, settings)
	if err != nil {
		return err
	}
	if !p.Runnable {
		return fmt.Errorf("no runnable project found at %s", dir)
	}
	if strings.TrimSpace(script) != "" && p.Web != nil {
		web := *p.Web
		web.DevScript = strings.TrimSpace(script)
		p.Web = &web
	}
	base, err := k.store.RuntimeBase()
	if err != nil {
		return err
	}
	res, err := console.SmartStart(p, settings, base)
	if err != nil {
		return err
	}
	if !res.OK {
		return fmt.Errorf("start did not succeed for %s", dir)
	}
	return nil
}

// pathProject rebuilds the same deterministic id used by StartPath, so the
// process recorded in process.json can be found and stopped/restarted.
func (k *kernelConsoleRuntime) pathProject(dir string) (console.Project, error) {
	settings, err := k.settings()
	if err != nil {
		return console.Project{}, err
	}
	p, err := k.workspaceProject(dir, settings)
	if err != nil {
		return p, err
	}
	if !p.Runnable {
		return p, fmt.Errorf("no runnable project found at %s", dir)
	}
	return p, nil
}

func (k *kernelConsoleRuntime) StopPath(dir string) error {
	p, err := k.pathProject(dir)
	if err != nil {
		return err
	}
	settings, err := k.settings()
	if err != nil {
		return err
	}
	return console.StopProject(p, settings)
}

func (k *kernelConsoleRuntime) RestartPath(dir string) error {
	if err := k.StopPath(dir); err != nil {
		return err
	}
	return k.StartPath(dir)
}

func (k *kernelConsoleRuntime) Stop(id string) error {
	p, settings, _, err := k.find(id)
	if err != nil {
		return err
	}
	return console.StopProject(p, settings)
}

func (k *kernelConsoleRuntime) Restart(id string) error {
	p, settings, rd, err := k.find(id)
	if err != nil {
		return err
	}
	res, err := console.SmartRestart(p, settings, rd)
	if err != nil {
		return err
	}
	if !res.OK {
		return fmt.Errorf("restart did not succeed for %s", id)
	}
	return nil
}

// settings returns the saved settings with detected JDK homes filled in for
// any missing entry. A config with defaultJdk "jdk8" but an empty jdks map
// would otherwise silently build and launch with the system JDK 17, breaking
// legacy Spring Boot 1.x / Lombok projects with module-access errors.
func (k *kernelConsoleRuntime) settings() (console.Settings, error) {
	set, err := k.store.LoadSettings()
	if err != nil {
		return set, err
	}
	for name, home := range console.CachedPlatformJDKs() {
		if set.JDKs[name] == "" && home != "" {
			set.JDKs[name] = home
		}
	}
	return set, nil
}

func (k *kernelConsoleRuntime) Settings() (console.Settings, error) {
	return k.settings()
}

func (k *kernelConsoleRuntime) SaveSettings(set console.Settings) error {
	return k.store.SaveSettings(set)
}

// InspectDirs returns the true view of each directory (detected type/port and
// live status from process.json), used for workspace stars in the galaxy.
func (k *kernelConsoleRuntime) InspectDirs(dirs []string) []console.Project {
	out := make([]console.Project, 0, len(dirs))
	cfgs, _ := k.store.LoadProjects()
	settings, _ := k.settings()
	applySaved := func(p *console.Project) {
		// Apply saved overrides or inherited global defaults so the detail page
		// echoes what launch will use. Keep the runtime truth InspectProject
		// just read: real port, live status and metrics.
		cfg, ok := cfgs[p.ID]
		if !ok {
			cfg = console.ProjectConfig{Enabled: p.Enabled}
		}
		live := p.Status
		livePort, liveURL, liveMetrics := p.Port, p.URL, p.Metrics
		console.ApplyProjectConfig(p, cfg, settings)
		p.Status = live
		p.Port, p.URL, p.Metrics = livePort, liveURL, liveMetrics
	}
	// Inspecting a directory probes its port, process and children; on Windows
	// each probe is an external command. Bound concurrency and keep input order.
	results := make([][]console.Project, len(dirs))
	sem := make(chan struct{}, 6)
	var wg sync.WaitGroup
	for i, dir := range dirs {
		wg.Add(1)
		sem <- struct{}{}
		go func(i int, dir string) {
			defer wg.Done()
			defer func() { <-sem }()
			p, err := console.InspectProject(dir, k.store.Root())
			if err != nil {
				return
			}
			applySaved(&p)
			k.workspaceDirsMu.Lock()
			if k.workspaceDirs == nil {
				k.workspaceDirs = map[string]string{}
			}
			k.workspaceDirs[p.ID] = p.Dir
			k.workspaceDirsMu.Unlock()
			list := []console.Project{p}
			for _, child := range console.InspectWorkspaceChildren(dir, k.store.Root()) {
				applySaved(&child)
				list = append(list, child)
			}
			results[i] = list
		}(i, dir)
	}
	wg.Wait()
	for _, list := range results {
		out = append(out, list...)
	}
	return out
}

// ProjectConfig returns the saved per-project overrides (empty when none),
// so the detail page can tell inherited defaults from individual choices.
func (k *kernelConsoleRuntime) ProjectConfig(id string) (console.ProjectConfig, error) {
	if err := console.ValidateProjectID(id); err != nil {
		return console.ProjectConfig{}, err
	}
	cfgs, err := k.store.LoadProjects()
	if err != nil {
		return console.ProjectConfig{}, err
	}
	return cfgs[id], nil
}

// SaveProjectConfig persists one project's run overrides to projects.json.
func (k *kernelConsoleRuntime) SaveProjectConfig(id string, cfg console.ProjectConfig) error {
	if err := console.ValidateProjectID(id); err != nil {
		return err
	}
	cfgs, err := k.store.LoadProjects()
	if err != nil {
		return err
	}
	old := cfgs[id]
	// A port change is written back to the file that declared it (vite.config
	// / application.properties). Only a real change triggers a write; other
	// settings never rewrite a config file.
	portChanged := cfg.Port != nil && (old.Port == nil || *old.Port != *cfg.Port)
	if portChanged {
		p, _, _, err := k.find(id)
		if err != nil {
			k.workspaceDirsMu.RLock()
			dir, ok := k.workspaceDirs[id]
			k.workspaceDirsMu.RUnlock()
			if ok {
				settings, _ := k.settings()
				if wp, werr := k.workspaceProject(dir, settings); werr == nil {
					p, err = wp, nil
				}
			}
		}
		if err == nil {
			if syncErr := console.SetDeclaredPort(p, *cfg.Port); syncErr != nil {
				return fmt.Errorf("端口未同步到配置文件: %w", syncErr)
			}
		}
	}
	cfgs[id] = cfg
	return k.store.SaveProjects(cfgs)
}

func (k *kernelConsoleRuntime) Toolchain() console.Toolchain {
	tc := console.DetectToolchain()
	// A path the person picked by hand is the strongest answer: honour the
	// saved settings so the settings page stops reporting "missing" for a
	// toolchain that is already configured.
	set, err := k.settings()
	if err != nil {
		return tc
	}
	if set.TomcatHome != "" {
		tc.TomcatHome = set.TomcatHome
	}
	if set.MavenHome != "" {
		tc.MavenHome = set.MavenHome
	}
	if set.NodeHome != "" {
		tc.NodeBin = set.NodeHome
	}
	if tc.JDKs == nil {
		tc.JDKs = map[string]string{}
	}
	for name, path := range set.JDKs {
		if path != "" {
			tc.JDKs[name] = path
		}
	}
	return tc
}

func (k *kernelConsoleRuntime) Build(id string) error {
	p, settings, _, err := k.find(id)
	if err != nil {
		return err
	}
	res, err := console.BuildProject(p, settings, console.BuildOptions{Quick: false})
	if err != nil {
		return err
	}
	if !res.OK {
		return fmt.Errorf("build did not succeed for %s", id)
	}
	return nil
}

// Jobs returns the persisted job ledger, optionally filtered by project.
func (k *kernelConsoleRuntime) Jobs(projectID string) []console.Job {
	return console.ListJobs(k.root, projectID)
}

// Job looks up one job by id.
func (k *kernelConsoleRuntime) Job(id string) (*console.Job, error) {
	return console.GetJob(k.root, id)
}

// Enqueue records a queued job and runs it asynchronously.
func (k *kernelConsoleRuntime) Enqueue(action console.JobAction, id string) (string, error) {
	job := console.NewJob(action, id)
	p, settings, rd, err := k.find(id)
	if err != nil {
		return "", err
	}
	go console.RunJob(job.ID, action, p, settings, rd)
	return job.ID, nil
}

// StartAll and StopAll drive bulk operations; the caller filters the projects.
func (k *kernelConsoleRuntime) StartAll(projects []console.Project) map[string]error {
	settings, err := k.settings()
	if err != nil {
		return map[string]error{"*": err}
	}
	return console.StartAll(projects, settings, k.root)
}

func (k *kernelConsoleRuntime) StopAll(projects []console.Project) map[string]error {
	settings, err := k.settings()
	if err != nil {
		return map[string]error{"*": err}
	}
	return console.StopAll(projects, settings, k.root)
}

// Probe returns reachability of a project's configured port.
func (k *kernelConsoleRuntime) Probe(id string) (bool, error) {
	p, err := k.resolveByID(id)
	if err != nil {
		return false, err
	}
	if p.Port == nil {
		return false, fmt.Errorf("project %s has no port", id)
	}
	return console.Ping(*p.Port)
}

// Metrics samples a running project's process. InspectProject expects the
// store root (it joins "runtime/<id>" itself); passing RuntimeBase() added a
// second "runtime" segment and made every telemetry poll miss process.json.
func (k *kernelConsoleRuntime) Metrics(id string) (*console.Metrics, error) {
	p, err := k.resolveByID(id)
	if err != nil {
		return nil, err
	}
	live, err := console.InspectProject(p.Dir, k.store.Root())
	if err != nil {
		return nil, err
	}
	if live.Metrics != nil {
		return live.Metrics, nil
	}
	if live.Status.PID == nil {
		return nil, fmt.Errorf("project %s is not running", id)
	}
	return console.SampleMetrics(*live.Status.PID, live.Type)
}

// Logs lists the log sources discovered for a project.
func (k *kernelConsoleRuntime) Logs(id string) ([]console.LogSource, error) {
	p, err := k.resolveByID(id)
	if err != nil {
		return nil, err
	}
	return console.DiscoverLogSourcesIn(p, k.store.Root()), nil
}

// SyncHot copies a project's static files once.
func (k *kernelConsoleRuntime) SyncHot(id string) error {
	p, _, _, err := k.find(id)
	if err != nil {
		return err
	}
	return console.SyncStaticFiles(p)
}

// DetectType reports the launch type of a directory before it is added.
func (k *kernelConsoleRuntime) DetectType(dir string) (console.ProjectType, console.ProjectMode) {
	return console.DetectProjectType(dir)
}

// SaveQuickCommands mirrors the desktop's quick commands into the console
// store so the model can read them as launch reference. Window-only write.
func (k *kernelConsoleRuntime) SaveQuickCommands(cmds map[string][]console.QuickCommand) error {
	k.quickMu.Lock()
	defer k.quickMu.Unlock()
	return k.store.SaveQuickCommands(cmds)
}

// LoadQuickCommands returns the synced quick commands, keyed by workspace root.
func (k *kernelConsoleRuntime) LoadQuickCommands() (map[string][]console.QuickCommand, error) {
	k.quickMu.Lock()
	defer k.quickMu.Unlock()
	return k.store.LoadQuickCommands()
}

// QuickCommandList returns one workspace's saved quick commands.
func (k *kernelConsoleRuntime) QuickCommandList(root string) ([]tool.QuickCommandSpec, error) {
	k.quickMu.Lock()
	defer k.quickMu.Unlock()
	table, err := k.store.LoadQuickCommands()
	if err != nil {
		return nil, err
	}
	out := make([]tool.QuickCommandSpec, 0, len(table[root]))
	for _, cmd := range table[root] {
		steps := make([]tool.QuickCommandStepSpec, 0, len(cmd.Steps))
		for _, st := range cmd.Steps {
			steps = append(steps, tool.QuickCommandStepSpec{ID: st.ID, Command: st.Command, WaitPort: st.WaitPort, TimeoutMs: st.TimeoutMs, OnTimeout: st.OnTimeout})
		}
		out = append(out, tool.QuickCommandSpec{ID: cmd.ID, Name: cmd.Name, Steps: steps, TerminalID: cmd.TerminalID})
	}
	return out, nil
}

// QuickCommandSave replaces one workspace's saved quick commands, leaving the
// other workspaces' entries in the shared table untouched.
func (k *kernelConsoleRuntime) QuickCommandSave(root string, cmds []tool.QuickCommandSpec) error {
	k.quickMu.Lock()
	defer k.quickMu.Unlock()
	table, err := k.store.LoadQuickCommands()
	if err != nil {
		return err
	}
	if table == nil {
		table = map[string][]console.QuickCommand{}
	}
	converted := make([]console.QuickCommand, 0, len(cmds))
	for _, cmd := range cmds {
		steps := make([]console.QuickCommandStep, 0, len(cmd.Steps))
		for _, st := range cmd.Steps {
			steps = append(steps, console.QuickCommandStep{ID: st.ID, Command: st.Command, WaitPort: st.WaitPort, TimeoutMs: st.TimeoutMs, OnTimeout: st.OnTimeout})
		}
		converted = append(converted, console.QuickCommand{ID: cmd.ID, Name: cmd.Name, Steps: steps, TerminalID: cmd.TerminalID})
	}
	table[root] = converted
	return k.store.SaveQuickCommands(table)
}

// SaveWorkspaceRoots mirrors the desktop's workspace list into the console
// store so the model's galaxy list can include workspace stars.
func (k *kernelConsoleRuntime) SaveWorkspaceRoots(roots []string) error {
	return k.store.SaveWorkspaceRoots(roots)
}

// LoadWorkspaceRoots returns the synced workspace roots.
func (k *kernelConsoleRuntime) LoadWorkspaceRoots() ([]string, error) {
	return k.store.LoadWorkspaceRoots()
}
