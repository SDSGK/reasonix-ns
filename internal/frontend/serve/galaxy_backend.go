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
		Runnable:         p.Runnable,
		Status:           string(p.Status.State),
		PreLaunchCommand: p.PreLaunchCommand,
	}
}

// GalaxyConfigure persists one project's pre-launch command, keeping all the
// other overrides the person configured in the galaxy. The returned view is
// re-scanned so the model sees the value the next launch will actually use.
func (k *kernelConsoleRuntime) GalaxyConfigure(ctx context.Context, id, preLaunch string) (tool.GalaxyProjectInfo, error) {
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
	cfg.PreLaunchCommand = preLaunch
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
	return tool.GalaxyProjectInfo{ID: id, PreLaunchCommand: cfg.PreLaunchCommand}, nil
}

// GalaxyStart launches a project through the same path the galaxy's own start
// button uses, then reports its id and URL so the host can render a jump card.
func (k *kernelConsoleRuntime) GalaxyStart(ctx context.Context, id string) (tool.GalaxyReceipt, error) {
	if err := ctx.Err(); err != nil {
		return tool.GalaxyReceipt{}, err
	}
	p, settings, rd, err := k.find(id)
	if err != nil {
		return tool.GalaxyReceipt{}, err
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
