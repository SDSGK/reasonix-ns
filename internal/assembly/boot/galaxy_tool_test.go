package boot

import (
	"testing"

	"reasonix/internal/contract/config"
	"reasonix/internal/contract/tool"
)

func TestAddGalaxyToolRegistration(t *testing.T) {
	reg := tool.NewRegistry()
	cfg := &config.Config{}
	link := addGalaxyTool(reg, cfg)
	if link == nil {
		t.Fatal("addGalaxyTool returned a nil link")
	}
	tl, ok := reg.Get("galaxy")
	if !ok {
		t.Fatal("galaxy tool was not registered by default")
	}
	if tl.Name() != "galaxy" {
		t.Fatalf("registered tool name = %q", tl.Name())
	}

	limited := tool.NewRegistry()
	cfg.Tools.Enabled = []string{"bash"}
	link = addGalaxyTool(limited, cfg)
	if _, ok := limited.Get("galaxy"); ok {
		t.Fatal("galaxy tool was registered despite an explicit tool whitelist")
	}
	if link == nil {
		t.Fatal("addGalaxyTool returned a nil link when disabled")
	}

	allowed := tool.NewRegistry()
	cfg.Tools.Enabled = []string{"bash", "galaxy"}
	if addGalaxyTool(allowed, cfg) == nil {
		t.Fatal("addGalaxyTool returned a nil link when galaxy is whitelisted")
	}
	if _, ok := allowed.Get("galaxy"); !ok {
		t.Fatal("galaxy tool was not registered when whitelisted")
	}
}
