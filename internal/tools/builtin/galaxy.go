package builtin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"reasonix/internal/contract/tool"
)

// GalaxyTool lets the model find, configure and launch a project shown in the
// Project Galaxy. A successful launch returns a jump card the host renders as
// a clickable card in the conversation.
func GalaxyTool(link *tool.GalaxyLink) tool.Tool { return &galaxyTool{link: link} }

type galaxyTool struct{ link *tool.GalaxyLink }

func (*galaxyTool) Name() string { return "galaxy" }
func (*galaxyTool) Description() string {
	return "Find, configure and launch projects in the Project Galaxy (星云). op=list finds projects by words of their name/id/type (empty query lists all); each row carries the id, status and preLaunchCommand. op=configure sets a project's preLaunchCommand — a shell script run in the project dir before the service, in the SAME shell so `nvm use 18` / `source venv/bin/activate` affect the service; pass an empty string to clear it. op=start launches a project (running its preLaunchCommand first) and returns a jump card the user can click to open the galaxy focused on that star. Use this when a user asks to start a project, or when a launch needs a preliminary step such as switching a Node version."
}
func (*galaxyTool) Schema() json.RawMessage {
	return json.RawMessage(`{"type":"object","properties":{"op":{"type":"string","enum":["list","configure","start"],"description":"list finds projects, configure sets the preLaunchCommand, start launches the project and returns a jump card."},"query":{"type":"string","description":"Words of the project name/id/type, for op=list; empty lists all."},"id":{"type":"string","description":"The project id, for configure and start; take it from op=list."},"preLaunchCommand":{"type":"string","description":"A shell script to run before the service, for op=configure. Empty clears it. Example: source ~/.nvm/nvm.sh && nvm use 18"}},"required":["op"],"additionalProperties":false}`)
}

func (*galaxyTool) ReadOnly() bool { return false }

func (t *galaxyTool) Execute(ctx context.Context, args json.RawMessage) (string, error) {
	var in struct {
		Op               string `json:"op"`
		Query            string `json:"query"`
		ID               string `json:"id"`
		PreLaunchCommand string `json:"preLaunchCommand"`
	}
	if err := json.Unmarshal(args, &in); err != nil {
		return "", fmt.Errorf("galaxy needs {\"op\": list|configure|start, ...}: %w", err)
	}
	host, ok := t.link.Host()
	if !ok {
		return "", tool.Refusal{Code: "galaxy.unavailable", Message: "The Project Galaxy is not available in this session."}
	}
	switch in.Op {
	case "list":
		rows, err := host.GalaxyList(in.Query)
		if err != nil {
			return "", err
		}
		if rows == nil {
			rows = []tool.GalaxyProjectInfo{}
		}
		out, _ := json.Marshal(struct {
			Projects []tool.GalaxyProjectInfo `json:"projects"`
		}{rows})
		return string(out), nil
	case "configure":
		if strings.TrimSpace(in.ID) == "" {
			return "", errors.New("galaxy.invalid_id: op=configure needs an id from op=list")
		}
		p, err := host.GalaxyConfigure(ctx, in.ID, in.PreLaunchCommand)
		if err != nil {
			return "", err
		}
		out, _ := json.Marshal(p)
		return string(out), nil
	case "start":
		if strings.TrimSpace(in.ID) == "" {
			return "", errors.New("galaxy.invalid_id: op=start needs an id from op=list")
		}
		r, err := host.GalaxyStart(ctx, in.ID)
		if err != nil {
			return "", err
		}
		out, _ := json.Marshal(r)
		return string(out), nil
	}
	return "", errors.New("galaxy needs op list, configure or start")
}
