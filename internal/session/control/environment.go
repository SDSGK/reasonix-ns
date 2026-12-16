package control

import (
	"context"
	"runtime"

	"reasonix/internal/contract/config"
	"reasonix/internal/platform/environment"
)

// EnvironmentRuntime is one detected runtime as the settings page shows it.
// Path is host state: it is what the binary resolved to, so the reader can see
// where a version actually lives. It is shown as-is, not model-visible text.
type EnvironmentRuntime struct {
	Binary        string   `json:"binary"`
	Version       string   `json:"version"`
	Path          string   `json:"path"`
	Found         bool     `json:"found"`
	OffPath       bool     `json:"offPath"`
	OtherVersions []string `json:"otherVersions,omitempty"`
	Error         string   `json:"error,omitempty"`
}

// EnvironmentProbe is the read-only view of startup detection: the runtimes,
// the configured inputs that shaped them, and the exact section fed to the
// model so the reader can copy it into a conversation as evidence.
type EnvironmentProbe struct {
	Runtimes   []EnvironmentRuntime `json:"runtimes"`
	OS         string               `json:"os"`
	Enabled    bool                 `json:"enabled"`
	Probes     []string             `json:"probes"`
	ExtraPaths []string             `json:"extraPaths,omitempty"`
	Prompt     string               `json:"prompt"`
}

// EnvironmentProbe reads the same detection boot feeds to the model. A normal
// read comes from the cache/snapshot the boot wrote, so the page shows what the
// model was actually given; force re-probes the machine now and writes the new
// answer back under the same key so the next boot keeps it.
func (c *Controller) EnvironmentProbe(ctx context.Context, force bool) EnvironmentProbe {
	cfg, err := config.LoadForRoot(c.workspaceRoot)
	if err != nil {
		return EnvironmentProbe{OS: runtime.GOOS + "/" + runtime.GOARCH, Runtimes: []EnvironmentRuntime{}}
	}
	probes := environment.DefaultProbes()
	if len(cfg.Environment.Probes) > 0 {
		probes = cfg.Environment.Probes
	}
	results := environment.RunProbesWithOptions(ctx, probes, environment.ProbeOptions{
		Overrides:      cfg.Environment.Tools,
		DenyRoots:      []string{c.workspaceRoot},
		ScanToolchains: true,
		ExtraPaths:     cfg.Environment.ExtraPaths,
		SnapshotDir:    config.CacheDir(),
		Force:          force,
	})
	view := EnvironmentProbe{
		OS:         runtime.GOOS + "/" + runtime.GOARCH,
		Enabled:    cfg.EnvironmentEnabled(),
		Probes:     append([]string(nil), probes...),
		ExtraPaths: append([]string(nil), cfg.Environment.ExtraPaths...),
		Runtimes:   make([]EnvironmentRuntime, 0, len(results)),
		// The shell line is a label on the bash tool, not a detection, and a
		// settings reader is looking at runtimes. Rendering with no shell keeps
		// every detected version the model sees and omits only that one label.
		Prompt: environment.FormatSection(results, runtime.GOOS+"/"+runtime.GOARCH, "", cfg.Environment.Tools),
	}
	for _, r := range results {
		view.Runtimes = append(view.Runtimes, EnvironmentRuntime{
			Binary:        r.Binary,
			Version:       firstLine(r.Output),
			Path:          r.Path,
			Found:         r.Found,
			OffPath:       r.InstalledOffPath,
			OtherVersions: append([]string(nil), r.OtherVersions...),
			Error:         r.Error,
		})
	}
	return view
}

// firstLine reduces a --version output to the line a person recognises. The
// full output stays in the prompt section; this is only the settings column.
func firstLine(s string) string {
	for i, c := range s {
		if c == '\n' || c == '\r' {
			return s[:i]
		}
	}
	return s
}
