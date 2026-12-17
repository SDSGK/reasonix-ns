package config

import (
	"os"
	"path/filepath"
	"regexp"
	"testing"

	"reasonix/internal/base/testenv"
)

// A hand-written source can reuse a vendor's or a project's glyph: the chosen
// mark must survive a save/load round trip, or the picker would forget it.
func TestProviderMarkSurvivesRoundTrip(t *testing.T) {
	dir := testenv.TempDir(t)
	t.Setenv("REASONIX_HOME", dir)
	path := filepath.Join(dir, "config.toml")

	for _, mark := range []string{"deepseek", "brain", ""} {
		cfg := LoadForEdit(path)
		cfg.Providers = []ProviderEntry{{
			Name: "custom", Kind: "openai", BaseURL: "https://x/v1",
			Models: []string{"m1"}, Default: "m1", Mark: mark,
		}}
		if err := cfg.SaveTo(path); err != nil {
			t.Fatal(err)
		}
		back := LoadForEdit(path)
		if len(back.Providers) != 1 || back.Providers[0].Mark != mark {
			t.Fatalf("mark %q came back as %v", mark, back.Providers)
		}
		if mark != "" {
			raw, _ := os.ReadFile(path)
			if !regexp.MustCompile(`mark\s*=\s*"` + regexp.QuoteMeta(mark) + `"`).Match(raw) {
				t.Fatalf("mark %q not written to TOML:\n%s", mark, raw)
			}
		}
	}
}
