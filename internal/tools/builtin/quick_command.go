package builtin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"reasonix/internal/contract/tool"
)

func init() { tool.RegisterBuiltin(quickCommandManage{}) }

// quickCommandManage lets the model edit the workbench's saved quick commands
// (the 快捷指令 module in the right workbench) for the current workspace. The
// commands live in the same store the desktop window mirrors, so an edit shows
// up in the panel and runs the same way as one made by hand.
type quickCommandManage struct {
	workDir string
	backend tool.QuickCommandBackend
}

func (quickCommandManage) Name() string { return "quick_command_manage" }

func (quickCommandManage) Description() string {
	return "Manage the user's saved workbench quick commands (the 快捷指令 module in the right workbench) for this workspace: named, ordered shell steps the user replays in a terminal. op=list shows their ids, names and steps; op=create adds one from name and steps; op=update changes name or steps by id; op=delete removes one by id. Steps take command plus optional waitPort (marks a dev-server step done), timeoutMs (default 8000) and onTimeout next|stop (default stop). Only edits the saved definitions and never runs them: use the galaxy tool to launch projects or let the user press Start. Ask the user when a name or step is unclear."
}

func (quickCommandManage) Schema() json.RawMessage {
	return json.RawMessage(`{"type":"object","properties":{"op":{"type":"string","enum":["list","create","update","delete"],"description":"list shows commands; create adds one from name and steps; update changes name or steps by id; delete removes by id."},"id":{"type":"string","description":"Quick command id, for update and delete; take it from op=list."},"name":{"type":"string","description":"Display name, for create or update (omit to keep the current name on update)."},"steps":{"type":"array","description":"Ordered shell steps, for create or update; on update it replaces the whole list.","items":{"type":"object","properties":{"command":{"type":"string","description":"Shell line to type, e.g. cd /path or bun run serve:dev."},"waitPort":{"type":"integer","description":"Optional port (1-65535) that marks a dev-server step done."},"timeoutMs":{"type":"integer","description":"Port wait budget in milliseconds; default 8000."},"onTimeout":{"type":"string","enum":["next","stop"],"description":"When waitPort times out: next advances, stop halts; default stop."}},"required":["command"],"additionalProperties":false}}},"required":["op"],"additionalProperties":false}`)
}

func (quickCommandManage) ReadOnly() bool { return false }

type quickCommandStepInput struct {
	Command   string `json:"command"`
	WaitPort  *int   `json:"waitPort"`
	TimeoutMs int    `json:"timeoutMs"`
	OnTimeout string `json:"onTimeout"`
}

func (t quickCommandManage) Execute(_ context.Context, args json.RawMessage) (string, error) {
	if t.backend == nil || strings.TrimSpace(t.workDir) == "" {
		return "", tool.Refusal{Code: "quick_command.unavailable", Message: "Quick commands are only available in a Studio workspace."}
	}
	var in quickCommandInput
	if err := json.Unmarshal(args, &in); err != nil {
		return "", fmt.Errorf(`quick_command_manage needs {"op": "list"|"create"|"update"|"delete", ...}: %w`, err)
	}
	cmds, err := t.backend.QuickCommandList(t.workDir)
	if err != nil {
		return "", err
	}
	if cmds == nil {
		cmds = []tool.QuickCommandSpec{}
	}
	op := strings.ToLower(strings.TrimSpace(in.Op))
	if op == "list" {
		out, _ := json.Marshal(struct {
			Root     string                  `json:"root"`
			Commands []tool.QuickCommandSpec `json:"commands"`
			Count    int                     `json:"count"`
		}{t.workDir, cmds, len(cmds)})
		return string(out), nil
	}
	var next []tool.QuickCommandSpec
	var out string
	switch op {
	case "create":
		next, out, err = applyQuickCommandCreate(cmds, in)
	case "update":
		next, out, err = applyQuickCommandUpdate(cmds, in)
	case "delete":
		next, out, err = applyQuickCommandDelete(cmds, in)
	default:
		return "", errors.New("quick_command_manage: op must be one of list, create, update or delete")
	}
	if err != nil {
		return "", err
	}
	if err := t.backend.QuickCommandSave(t.workDir, next); err != nil {
		return "", err
	}
	return out, nil
}

type quickCommandInput struct {
	Op    string                   `json:"op"`
	ID    string                   `json:"id"`
	Name  string                   `json:"name"`
	Steps *[]quickCommandStepInput `json:"steps"`
}

func applyQuickCommandCreate(cmds []tool.QuickCommandSpec, in quickCommandInput) ([]tool.QuickCommandSpec, string, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return nil, "", errors.New("quick_command_manage.create needs a non-empty name; ask the user what the command should be called")
	}
	if in.Steps == nil || len(*in.Steps) == 0 {
		return nil, "", errors.New("quick_command_manage.create needs steps: at least one shell command to run in order")
	}
	steps, err := buildQuickCommandSteps(*in.Steps)
	if err != nil {
		return nil, "", err
	}
	cmd := tool.QuickCommandSpec{ID: nextQuickCommandID(cmds), Name: name, Steps: steps}
	next := append(cmds, cmd)
	out, _ := json.Marshal(cmd)
	return next, string(out), nil
}

func applyQuickCommandUpdate(cmds []tool.QuickCommandSpec, in quickCommandInput) ([]tool.QuickCommandSpec, string, error) {
	id := strings.TrimSpace(in.ID)
	if id == "" {
		return nil, "", errors.New("quick_command_manage.update needs id from op=list")
	}
	idx := quickCommandIndex(cmds, id)
	if idx < 0 {
		return nil, "", fmt.Errorf("quick_command_manage: no quick command with id %q; call op=list to find ids", id)
	}
	name := strings.TrimSpace(in.Name)
	if name == "" && in.Steps == nil {
		return nil, "", errors.New("quick_command_manage.update needs a new name or steps")
	}
	next := cmds[idx]
	if name != "" {
		next.Name = name
	}
	if in.Steps != nil {
		if len(*in.Steps) == 0 {
			return nil, "", errors.New("quick_command_manage.update needs at least one step; use op=delete to remove the command")
		}
		steps, err := buildQuickCommandSteps(*in.Steps)
		if err != nil {
			return nil, "", err
		}
		next.Steps = steps
	}
	updated := append([]tool.QuickCommandSpec(nil), cmds...)
	updated[idx] = next
	out, _ := json.Marshal(next)
	return updated, string(out), nil
}

func applyQuickCommandDelete(cmds []tool.QuickCommandSpec, in quickCommandInput) ([]tool.QuickCommandSpec, string, error) {
	id := strings.TrimSpace(in.ID)
	if id == "" {
		return nil, "", errors.New("quick_command_manage.delete needs id from op=list")
	}
	if quickCommandIndex(cmds, id) < 0 {
		return nil, "", fmt.Errorf("quick_command_manage: no quick command with id %q; call op=list to find ids", id)
	}
	kept := make([]tool.QuickCommandSpec, 0, len(cmds))
	for _, c := range cmds {
		if c.ID != id {
			kept = append(kept, c)
		}
	}
	out, _ := json.Marshal(struct {
		ID      string `json:"id"`
		Deleted bool   `json:"deleted"`
	}{id, true})
	return kept, string(out), nil
}

func quickCommandIndex(cmds []tool.QuickCommandSpec, id string) int {
	for i := range cmds {
		if cmds[i].ID == id {
			return i
		}
	}
	return -1
}

func buildQuickCommandSteps(in []quickCommandStepInput) ([]tool.QuickCommandStepSpec, error) {
	steps := make([]tool.QuickCommandStepSpec, 0, len(in))
	base := time.Now().UnixNano()
	for i, s := range in {
		command := strings.TrimSpace(s.Command)
		if command == "" {
			return nil, fmt.Errorf("quick_command_manage: step %d needs a non-empty command", i+1)
		}
		timeout := s.TimeoutMs
		if timeout <= 0 {
			timeout = 8000
		}
		onTimeout := strings.ToLower(strings.TrimSpace(s.OnTimeout))
		if onTimeout == "" {
			onTimeout = "stop"
		}
		if onTimeout != "next" && onTimeout != "stop" {
			return nil, fmt.Errorf("quick_command_manage: step %d onTimeout must be next or stop, got %q", i+1, s.OnTimeout)
		}
		if s.WaitPort != nil && (*s.WaitPort < 1 || *s.WaitPort > 65535) {
			return nil, fmt.Errorf("quick_command_manage: step %d waitPort must be between 1 and 65535, got %d", i+1, *s.WaitPort)
		}
		steps = append(steps, tool.QuickCommandStepSpec{
			ID: fmt.Sprintf("qs-%d-%d", base, i+1), Command: command, WaitPort: s.WaitPort, TimeoutMs: timeout, OnTimeout: onTimeout,
		})
	}
	return steps, nil
}

func nextQuickCommandID(cmds []tool.QuickCommandSpec) string {
	have := make(map[string]bool, len(cmds))
	for _, c := range cmds {
		have[c.ID] = true
	}
	base := time.Now().UnixNano()
	id := fmt.Sprintf("qc-%d", base)
	for i := 1; have[id]; i++ {
		id = fmt.Sprintf("qc-%d-%d", base, i)
	}
	return id
}
