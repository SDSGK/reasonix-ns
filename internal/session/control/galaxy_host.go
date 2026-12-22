package control

import (
	"context"
	"encoding/json"
	"fmt"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/tool"
)

// startGalaxy binds the galaxy link to a host that wraps the storage backend
// and emits a jump card after a successful launch. The backend is supplied by
// the frontend layer (which owns the console store); the controller only adds
// the event, so it never imports that layer.
func (c *Controller) startGalaxy(link *tool.GalaxyLink, backend tool.GalaxyBackend) {
	if link == nil || backend == nil {
		return
	}
	link.Bind(&galaxyHost{backend: backend, sink: c.sink})
}

type galaxyHost struct {
	backend tool.GalaxyBackend
	sink    event.Sink
}

func (h *galaxyHost) GalaxyList(query string) ([]tool.GalaxyProjectInfo, error) {
	return h.backend.GalaxyList(query)
}

func (h *galaxyHost) GalaxyConfigure(ctx context.Context, id, pre string) (tool.GalaxyProjectInfo, error) {
	return h.backend.GalaxyConfigure(ctx, id, pre)
}

func (h *galaxyHost) GalaxyConfigurePatch(ctx context.Context, id string, patch tool.GalaxyConfigPatch) (tool.GalaxyProjectInfo, error) {
	return h.backend.GalaxyConfigurePatch(ctx, id, patch)
}

func (h *galaxyHost) GalaxyStop(ctx context.Context, id string) (tool.GalaxyReceipt, error) {
	return h.backend.GalaxyStop(ctx, id)
}

func (h *galaxyHost) GalaxyQuickCommands() ([]tool.GalaxyQuickCommand, error) {
	return h.backend.GalaxyQuickCommands()
}

func (h *galaxyHost) GalaxyStart(ctx context.Context, id, script string) (tool.GalaxyReceipt, error) {
	r, err := h.backend.GalaxyStart(ctx, id, script)
	if err != nil {
		return r, err
	}
	// A successful launch becomes a clickable card in the conversation. The
	// frontend reads Detail as a GalaxyCard and focuses that star on click.
	if r.Card != nil {
		detail, _ := json.Marshal(r.Card)
		h.sink.Emit(event.Event{
			Kind:   event.Notice,
			Level:  event.LevelInfo,
			Code:   event.NoticeCodeGalaxyLaunch,
			Text:   fmt.Sprintf("已在星云中启动 %s", r.Name),
			Detail: string(detail),
		})
	}
	return r, nil
}
