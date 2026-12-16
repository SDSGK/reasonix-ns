package config

import (
	"reflect"
	"strings"
	"testing"

	"github.com/BurntSushi/toml"
)

func TestRenderTOMLPersistsOfflineEnvironment(t *testing.T) {
	cfg := Default()
	cfg.Environment.Offline = true

	for _, scope := range []RenderScope{RenderScopeFull, RenderScopeUser, RenderScopeProject} {
		rendered := RenderTOMLForScope(cfg, scope)
		if !strings.Contains(rendered, "offline = true") {
			t.Fatalf("%s-scope render missing offline declaration", scope)
		}

		back := Default()
		if _, err := toml.Decode(rendered, back); err != nil {
			t.Fatalf("%s-scope round-trip decode: %v", scope, err)
		}
		if !back.Environment.Offline {
			t.Fatalf("%s-scope round-trip lost offline declaration", scope)
		}
	}
}

func TestRenderTOMLPersistsProbesAndExtraPaths(t *testing.T) {
	cfg := Default()
	cfg.Environment.Probes = []string{"node --version", "java -version"}
	cfg.Environment.ExtraPaths = []string{"~/.nvm/versions/node/*/bin", "~/sdk/go*/bin"}

	rendered := RenderTOMLForScope(cfg, RenderScopeFull)
	back := Default()
	if _, err := toml.Decode(rendered, back); err != nil {
		t.Fatalf("round-trip decode: %v", err)
	}
	if !reflect.DeepEqual(back.Environment.Probes, cfg.Environment.Probes) {
		t.Fatalf("probes = %v, want %v", back.Environment.Probes, cfg.Environment.Probes)
	}
	if !reflect.DeepEqual(back.Environment.ExtraPaths, cfg.Environment.ExtraPaths) {
		t.Fatalf("extra_paths = %v, want %v", back.Environment.ExtraPaths, cfg.Environment.ExtraPaths)
	}
}
