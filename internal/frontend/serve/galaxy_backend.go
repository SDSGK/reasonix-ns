package serve

import (
	"context"
	"fmt"
	"strings"

	"reasonix/internal/contract/tool"
	"reasonix/internal/frontend/console"
)

// GalaxyBackend is the storage+launch half of the galaxy tool. The console
// runtime already owns the project store and the launch code, so this is a
// thin adaptation of the same view the desktop galaxy shows.
var _ tool.GalaxyBackend = (*kernelConsoleRuntime)(nil)

// GalaxyList maps the console's project view to what the model needs: stable
// id, name, type, status and the pre-launch script. Empty query lists all.
func (k *kernelConsoleRuntime) GalaxyList(query string) ([]tool.GalaxyProjectInfo, error) {
	projects, errs := k.Projects()
	if len(errs) > 0 {
		return nil, fmt.Errorf("console: %s", strings.Join(errs, "; "))
	}
	// The desktop star map also shows Reasonix workspaces, which are not in
	// the console scan (settings.Folders). The desktop syncs their roots here;
	// include them so op=list matches what the person sees in the galaxy.
	roots, _ := k.store.LoadWorkspaceRoots()
	seen := make(map[string]bool, len(projects))
	for _, p := range projects {
		seen[p.ID] = true
	}
	for _, root := range roots {
		if strings.TrimSpace(root) == "" {
			continue
		}
		wp, err := console.InspectProject(root, k.store.Root())
		if err != nil || seen[wp.ID] {
			continue
		}
		seen[wp.ID] = true
		wp.Source = console.SourceConsole
		projects = append(projects, wp)
	}
	words := strings.Fields(strings.ToLower(query))
	out := make([]tool.GalaxyProjectInfo, 0, len(projects))
	for _, p := range projects {
		if !galaxyMatches(p, words) {
			continue
		}
		out = append(out, galaxyInfo(p))
	}
	return out, nil
}

func galaxyMatches(p console.Project, words []string) bool {
	if len(words) == 0 {
		return true
	}
	fields := []string{strings.ToLower(p.Name), strings.ToLower(p.ID), strings.ToLower(string(p.Type))}
	for _, word := range words {
		matched := false
		for _, field := range fields {
			if strings.Contains(field, word) {
				matched = true
				break
			}
		}
		if !matched {
			return false
		}
	}
	return true
}

func galaxyInfo(p console.Project) tool.GalaxyProjectInfo {
	return tool.GalaxyProjectInfo{
		ID:               p.ID,
		Name:             p.Name,
		Type:             string(p.Type),
		Mode:             string(p.Mode),
		Port:             p.Port,
		Runnable:         p.Runnable,
		Status:           string(p.Status.State),
		PreLaunchCommand: p.PreLaunchCommand,
		RunScripts:       runScriptsOf(p),
	}
}

// runScriptsOf returns the npm scripts that can start this project, so the
// model can pick dev/test/prod from package.json instead of always the default.
func runScriptsOf(p console.Project) []string {
	if p.Web == nil {
		return nil
	}
	return p.Web.RunScripts
}

// GalaxyConfigure persists one project's pre-launch command, keeping all the
// other overrides the person configured in the galaxy. Kept for callers that
// only ever set the pre-launch script; the tool itself uses the patch form.
func (k *kernelConsoleRuntime) GalaxyConfigure(ctx context.Context, id, preLaunch string) (tool.GalaxyProjectInfo, error) {
	return k.GalaxyConfigurePatch(ctx, id, tool.GalaxyConfigPatch{PreLaunchCommand: &preLaunch})
}

// GalaxyConfigurePatch applies only the fields the model actually supplied.
// A nil field leaves the saved override untouched; an explicit value writes
// it (empty string clears the pre-launch/mode, port 0 clears the port override).
// The returned view is re-scanned so the model sees what the next launch uses.
func (k *kernelConsoleRuntime) GalaxyConfigurePatch(ctx context.Context, id string, patch tool.GalaxyConfigPatch) (tool.GalaxyProjectInfo, error) {
	if err := ctx.Err(); err != nil {
		return tool.GalaxyProjectInfo{}, err
	}
	if err := console.ValidateProjectID(id); err != nil {
		return tool.GalaxyProjectInfo{}, err
	}
	cfgs, err := k.store.LoadProjects()
	if err != nil {
		return tool.GalaxyProjectInfo{}, err
	}
	cfg := cfgs[id]
	if patch.PreLaunchCommand != nil {
		cfg.PreLaunchCommand = *patch.PreLaunchCommand
	}
	if patch.Mode != nil {
		cfg.Mode = *patch.Mode
	}
	if patch.Port != nil {
		if *patch.Port == 0 {
			cfg.Port = nil
		} else {
			port := *patch.Port
			cfg.Port = &port
		}
	}
	if err := console.ValidateProjectConfig(cfg); err != nil {
		return tool.GalaxyProjectInfo{}, err
	}
	cfgs[id] = cfg
	if err := k.store.SaveProjects(cfgs); err != nil {
		return tool.GalaxyProjectInfo{}, err
	}
	projects, errs := k.Projects()
	if len(errs) > 0 {
		return tool.GalaxyProjectInfo{}, fmt.Errorf("console: %s", strings.Join(errs, "; "))
	}
	for _, p := range projects {
		if p.ID == id {
			return galaxyInfo(p), nil
		}
	}
	// The id passed validation but no scanned project carries it (e.g. a
	// project removed from disk). Return the saved view rather than pretending
	// the write failed.
	return tool.GalaxyProjectInfo{ID: id, PreLaunchCommand: cfg.PreLaunchCommand, Mode: cfg.Mode, Port: cfg.Port}, nil
}

// GalaxyStart launches a project through the same path the galaxy's own start
// button uses, then reports its id and URL so the host can render a jump card.
func (k *kernelConsoleRuntime) GalaxyStart(ctx context.Context, id, script string) (tool.GalaxyReceipt, error) {
	if err := ctx.Err(); err != nil {
		return tool.GalaxyReceipt{}, err
	}
	p, settings, rd, err := k.find(id)
	if err != nil {
		// A workspace star is not in the console scan, so find() misses it.
		// Start it through the same path the galaxy's own launch button uses.
		roots, _ := k.store.LoadWorkspaceRoots()
		for _, root := range roots {
			wp, perr := console.InspectProject(root, k.store.Root())
			if perr != nil || wp.ID != id {
				continue
			}
			if perr := k.StartPathWithScript(root, script); perr != nil {
				return tool.GalaxyReceipt{}, perr
			}
			// Re-read for the live URL the process actually bound.
			live, _ := console.InspectProject(root, k.store.Root())
			message := fmt.Sprintf("已启动 %s", live.Name)
			if live.URL != "" {
				message += "：" + live.URL
			}
			return tool.GalaxyReceipt{
				Action: "start", ID: id, Name: live.Name, Message: message,
				Card: &tool.GalaxyCard{ProjectID: id, Name: live.Name, URL: live.URL},
			}, nil
		}
		return tool.GalaxyReceipt{}, err
	}
	// A project can have several dev scripts (dev / dev:test / dev:prod).
	// Use the one the model picked from op=list's runScripts for this launch.
	if strings.TrimSpace(script) != "" && p.Web != nil {
		web := *p.Web
		web.DevScript = strings.TrimSpace(script)
		p.Web = &web
	}
	res, err := console.SmartStart(p, settings, rd)
	if err != nil {
		return tool.GalaxyReceipt{}, err
	}
	if !res.OK {
		return tool.GalaxyReceipt{}, fmt.Errorf("console: start did not succeed for %s", id)
	}
	message := fmt.Sprintf("已启动 %s", p.Name)
	if res.URL != "" {
		message += "：" + res.URL
	}
	return tool.GalaxyReceipt{
		Action:  "start",
		ID:      id,
		Name:    p.Name,
		Message: message,
		Card:    &tool.GalaxyCard{ProjectID: id, Name: p.Name, URL: res.URL},
	}, nil
}

// GalaxyQuickCommands returns the quick commands the desktop synced, flattened
// to name + step commands as reference for the model. It never runs them.
func (k *kernelConsoleRuntime) GalaxyQuickCommands() ([]tool.GalaxyQuickCommand, error) {
	table, err := k.store.LoadQuickCommands()
	if err != nil {
		return nil, err
	}
	out := make([]tool.GalaxyQuickCommand, 0)
	for root, cmds := range table {
		for _, cmd := range cmds {
			steps := make([]string, 0, len(cmd.Steps))
			for _, s := range cmd.Steps {
				steps = append(steps, s.Command)
			}
			out = append(out, tool.GalaxyQuickCommand{ProjectRoot: root, Name: cmd.Name, Steps: steps})
		}
	}
	return out, nil
}

// GalaxyStop recalls a project through the same stop path the galaxy's own
// recall button uses. A workspace star is not in the console scan, so find()
// misses it — fall back to the synced workspace roots, like GalaxyStart.
func (k *kernelConsoleRuntime) GalaxyStop(ctx context.Context, id string) (tool.GalaxyReceipt, error) {
	if err := ctx.Err(); err != nil {
		return tool.GalaxyReceipt{}, err
	}
	p, settings, _, err := k.find(id)
	if err != nil {
		roots, _ := k.store.LoadWorkspaceRoots()
		for _, root := range roots {
			wp, perr := console.InspectProject(root, k.store.Root())
			if perr != nil || wp.ID != id {
				continue
			}
			if perr := k.StopPath(root); perr != nil {
				return tool.GalaxyReceipt{}, perr
			}
			return tool.GalaxyReceipt{
				Action: "stop", ID: id, Name: wp.Name, Message: fmt.Sprintf("已回收 %s", wp.Name),
			}, nil
		}
		return tool.GalaxyReceipt{}, err
	}
	if err := console.StopProject(p, settings); err != nil {
		return tool.GalaxyReceipt{}, err
	}
	return tool.GalaxyReceipt{
		Action: "stop", ID: id, Name: p.Name, Message: fmt.Sprintf("已回收 %s", p.Name),
	}, nil
}
