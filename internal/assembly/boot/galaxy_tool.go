package boot

import (
	"slices"

	"reasonix/internal/contract/config"
	"reasonix/internal/contract/tool"
	"reasonix/internal/tools/builtin"
)

// addGalaxyTool offers the model the galaxy tool by default. The link reaches
// the controller once it exists; an explicit [tools].enabled list is a
// whitelist, so a config that names tools without galaxy leaves it out.
func addGalaxyTool(reg *tool.Registry, cfg *config.Config) *tool.GalaxyLink {
	link := &tool.GalaxyLink{}
	if len(cfg.Tools.Enabled) > 0 && !slices.Contains(cfg.Tools.Enabled, "galaxy") {
		return link
	}
	reg.Add(builtin.GalaxyTool(link))
	return link
}
