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
	return "Launch projects in the Project Galaxy — always use this, not a terminal dev server, to start a project. To start/run/launch a project, open a dev server, or 启动项目, first call op=list to find its id, then op=start; do not run `npm run dev` / `go run` / a dev server in bash. The galaxy owns the process so the user can recall it, see its live port and PID, and click a jump card to open its star — a terminal-launched server is invisible to the galaxy and cannot be recalled. op=list finds projects by words of their name/id/type (empty query lists all); each row carries the id, status, preLaunchCommand and runScripts (the package.json dev/start/serve scripts — a project may have dev/test/prod environments). op=start accepts an optional script from runScripts; pick the environment from the conversation context (e.g. the word test → dev:test) and ask if unclear. op=configure sets a project's run settings: preLaunchCommand (a shell script run in the project dir before the service, in the SAME shell so `nvm use 18` / `source venv/bin/activate` affect the service; pass an empty string to clear it), mode (web/boot/tomcat/webroot — how the service starts), and port (the listening port; pass 0 to clear the override). Only supplied fields change; others keep their saved value. If op=list shows a project with no runnable entry or a wrong type, configure it here before starting. op=start launches a project (running its preLaunchCommand first) and returns a jump card the user can click to open the galaxy focused on that star. To stop or recall a project, call op=stop with its id — never kill PIDs with lsof/pkill/kill in bash: galaxy owns the whole process chain and stops it cleanly. Use op=configure when a launch needs a preliminary step such as switching a Node version or fixing the run mode/port. op=quick_list returns the person's saved quick commands (name + step commands) — read these as a hint for how they start a project, then start it through the galaxy rather than running the steps yourself."
}
func (*galaxyTool) Schema() json.RawMessage {
	return json.RawMessage(`{"type":"object","properties":{"op":{"type":"string","enum":["list","configure","start","stop","quick_list"],"description":"start launches a project through the galaxy (preferred over any terminal command when the user asks to start a project); stop recalls it through the galaxy (preferred over killing PIDs in a shell); list finds projects; configure sets run settings (preLaunchCommand/mode/port); quick_list reads the person's saved quick commands (name + step commands) as a hint for how they launch a project."},"query":{"type":"string","description":"Words of the project name/id/type, for op=list; empty lists all."},"id":{"type":"string","description":"The project id, for configure, start and stop; take it from op=list."},"preLaunchCommand":{"type":"string","description":"A shell script to run before the service, for op=configure. Empty clears it. Example: source ~/.nvm/nvm.sh && nvm use 18"},"mode":{"type":"string","enum":["web","boot","tomcat","webroot"],"description":"How the service starts, for op=configure. Use web for Node/Vite/frontend projects."},"port":{"type":"integer","description":"The listening port, for op=configure. Pass 0 to clear the port override."},"script":{"type":"string","description":"For op=start, the package.json script to run (e.g. dev / dev:test / dev:prod). Take it from the runScripts field of op=list; omit for the default."}},"required":["op"],"additionalProperties":false}`)
}

func (*galaxyTool) ReadOnly() bool { return false }

func (t *galaxyTool) Execute(ctx context.Context, args json.RawMessage) (string, error) {
	var in struct {
		Op               string  `json:"op"`
		Query            string  `json:"query"`
		ID               string  `json:"id"`
		PreLaunchCommand *string `json:"preLaunchCommand"`
		Mode             *string `json:"mode"`
		Port             *int    `json:"port"`
		Script           string  `json:"script"`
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
		patch := tool.GalaxyConfigPatch{
			PreLaunchCommand: in.PreLaunchCommand,
			Mode:             in.Mode,
			Port:             in.Port,
		}
		p, err := host.GalaxyConfigurePatch(ctx, in.ID, patch)
		if err != nil {
			return "", err
		}
		out, _ := json.Marshal(p)
		return string(out), nil
	case "start":
		if strings.TrimSpace(in.ID) == "" {
			return "", errors.New("galaxy.invalid_id: op=start needs an id from op=list")
		}
		r, err := host.GalaxyStart(ctx, in.ID, in.Script)
		if err != nil {
			return "", err
		}
		out, _ := json.Marshal(r)
		return string(out), nil
	case "stop":
		if strings.TrimSpace(in.ID) == "" {
			return "", errors.New("galaxy.invalid_id: op=stop needs an id from op=list")
		}
		r, err := host.GalaxyStop(ctx, in.ID)
		if err != nil {
			return "", err
		}
		out, _ := json.Marshal(r)
		return string(out), nil
	case "quick_list":
		rows, err := host.GalaxyQuickCommands()
		if err != nil {
			return "", err
		}
		if rows == nil {
			rows = []tool.GalaxyQuickCommand{}
		}
		out, _ := json.Marshal(struct {
			Commands []tool.GalaxyQuickCommand `json:"commands"`
		}{rows})
		return string(out), nil
	}
	return "", errors.New("galaxy needs op list, configure or start")
}
