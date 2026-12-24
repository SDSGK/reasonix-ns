package tool

import (
	"context"
	"sync"
)

// GalaxyProjectInfo is one project the model can configure or launch from a
// conversation. It mirrors the fields a person sees in the galaxy detail page.
type GalaxyProjectInfo struct {
	ID               string   `json:"id"`
	Name             string   `json:"name"`
	Type             string   `json:"type"`
	Mode             string   `json:"mode"`
	Port             *int     `json:"port,omitempty"`
	Runnable         bool     `json:"runnable"`
	Status           string   `json:"status"`
	PreLaunchCommand string   `json:"preLaunchCommand,omitempty"`
	RunScripts       []string `json:"runScripts,omitempty"`
}

// GalaxyConfigPatch is one configure call. Pointer fields distinguish
// "not supplied" (leave the saved override untouched) from an explicit clear
// (preLaunchCommand = "" clears it; mode = "" clears the mode override). A nil
// port leaves the port override untouched; a port of 0 clears it.
type GalaxyConfigPatch struct {
	PreLaunchCommand *string `json:"preLaunchCommand,omitempty"`
	Mode             *string `json:"mode,omitempty"`
	Port             *int    `json:"port,omitempty"`
}

// GalaxyCard is the jump card the host renders after a successful launch. The
// frontend uses ProjectID to focus that star when the person clicks it.
type GalaxyCard struct {
	ProjectID string `json:"projectId"`
	Name      string `json:"name"`
	URL       string `json:"url,omitempty"`
}

// GalaxyReceipt is what a galaxy action did, returned verbatim to the model.
type GalaxyReceipt struct {
	Action  string      `json:"action"`
	ID      string      `json:"id"`
	Name    string      `json:"name"`
	Message string      `json:"message"`
	Card    *GalaxyCard `json:"card,omitempty"`
}

// GalaxyBackend is the storage+launch half, implemented in the frontend layer
// which owns the console store. It does not emit UI events.
type GalaxyBackend interface {
	GalaxyList(query string) ([]GalaxyProjectInfo, error)
	GalaxyConfigure(ctx context.Context, id, preLaunch string) (GalaxyProjectInfo, error)
	GalaxyConfigurePatch(ctx context.Context, id string, patch GalaxyConfigPatch) (GalaxyProjectInfo, error)
	GalaxyStart(ctx context.Context, id, script string) (GalaxyReceipt, error)
	GalaxyStop(ctx context.Context, id string) (GalaxyReceipt, error)
	GalaxyQuickCommands() ([]GalaxyQuickCommand, error)
}

// GalaxyHost is the controller side of the galaxy tool: the backend wrapped so
// a successful launch also emits the jump card. It is reached through
// GalaxyLink so the tool can be registered before the controller exists.
type GalaxyHost interface {
	GalaxyList(query string) ([]GalaxyProjectInfo, error)
	GalaxyConfigure(ctx context.Context, id, preLaunch string) (GalaxyProjectInfo, error)
	GalaxyConfigurePatch(ctx context.Context, id string, patch GalaxyConfigPatch) (GalaxyProjectInfo, error)
	GalaxyStart(ctx context.Context, id, script string) (GalaxyReceipt, error)
	GalaxyStop(ctx context.Context, id string) (GalaxyReceipt, error)
	GalaxyQuickCommands() ([]GalaxyQuickCommand, error)
}

// GalaxyQuickCommand is one named sequence the model may read as a hint for
// how a person launches a project. It is reference data, not executable here.
type GalaxyQuickCommand struct {
	ProjectRoot string   `json:"projectRoot"`
	Name        string   `json:"name"`
	Steps       []string `json:"steps"`
}

// GalaxyLink joins the galaxy tool, built with the registry, to the controller
// that exists only afterwards.
type GalaxyLink struct {
	mu   sync.RWMutex
	host GalaxyHost
}

func (l *GalaxyLink) Bind(h GalaxyHost) {
	l.mu.Lock()
	l.host = h
	l.mu.Unlock()
}

func (l *GalaxyLink) Host() (GalaxyHost, bool) {
	if l == nil {
		return nil, false
	}
	l.mu.RLock()
	defer l.mu.RUnlock()
	return l.host, l.host != nil
}
