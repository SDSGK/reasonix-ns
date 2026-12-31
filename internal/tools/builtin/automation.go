package builtin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"reasonix/internal/contract/tool"
	"reasonix/internal/state/automation"
)

func init() { tool.RegisterBuiltin(automationManage{}) }

// automationManage lets the model manage the user's scheduled automations
// through the same store the Studio automation API uses. workDir is the
// session's workspace: a relative scope resolves against it, while an omitted
// scope uses the automations folder rather than whichever project is open.
// state is only set by tests; the zero value shares the scheduler's store.
type automationManage struct {
	workDir string
	state   *automation.Store
}

func (automationManage) Name() string { return "automation_manage" }

func (automationManage) Description() string {
	return "Manage the user's scheduled automation tasks (unattended Studio runs). op=list lists tasks with their ids and settings; op=create adds a task from name, prompt (what to do and how to know it is done), repeat once|hourly|daily|weekly (default daily), time HH:MM local (default 09:00; for once, the next occurrence), optional scope workspace path (default the automations folder), permission yolo|ask (default yolo) and unattended default-first|stop (default default-first); op=toggle pauses (enabled=false) or resumes (true) a task by id; op=delete removes a task by id and keeps its history. Tasks run only inside their scope and stop on high-risk decisions; ask the user when a required detail is unclear."
}

func (automationManage) Schema() json.RawMessage {
	return json.RawMessage(`{"type":"object","properties":{
"op":{"type":"string","enum":["list","create","toggle","delete"],"description":"list, create, toggle or delete a scheduled task."},
"id":{"type":"string","description":"Task id from op=list."},
"enabled":{"type":"boolean","description":"For op=toggle: false pauses the task, true resumes it."},
"name":{"type":"string","description":"Task name, for op=create."},
"prompt":{"type":"string","description":"What the run should do and its completion criteria, for op=create."},
"repeat":{"type":"string","enum":["once","hourly","daily","weekly"],"description":"Schedule for op=create; default daily."},
"time":{"type":"string","description":"Local 24-hour HH:MM for op=create; default 09:00."},
"scope":{"type":"string","description":"Existing workspace directory for op=create; default the automations folder."},
"permission":{"type":"string","enum":["yolo","ask"],"description":"Run permission for op=create; default yolo."},
"unattended":{"type":"string","enum":["default-first","stop"],"description":"Decision policy for op=create; default default-first."}
},"required":["op"],"additionalProperties":false}`)
}

// ReadOnly is false: every op but list changes the unattended schedule the
// host runs against this workspace, so the call takes the serial write path.
func (automationManage) ReadOnly() bool { return false }

func (t automationManage) store() *automation.Store {
	if t.state != nil {
		return t.state
	}
	return automation.Default
}

func (t automationManage) Execute(_ context.Context, args json.RawMessage) (string, error) {
	var in struct {
		Op         string `json:"op"`
		ID         string `json:"id"`
		Enabled    *bool  `json:"enabled"`
		Name       string `json:"name"`
		Prompt     string `json:"prompt"`
		Repeat     string `json:"repeat"`
		Time       string `json:"time"`
		Scope      string `json:"scope"`
		Permission string `json:"permission"`
		Unattended string `json:"unattended"`
	}
	if err := json.Unmarshal(args, &in); err != nil {
		return "", fmt.Errorf(`automation_manage needs {"op": "list"|"create"|"toggle"|"delete", ...}: %w`, err)
	}
	store := t.store()
	switch strings.ToLower(strings.TrimSpace(in.Op)) {
	case "list":
		tasks, _, err := store.List()
		if err != nil {
			return "", err
		}
		if tasks == nil {
			tasks = []automation.Task{}
		}
		out, err := json.Marshal(struct {
			Tasks []automation.Task `json:"tasks"`
			Count int               `json:"count"`
		}{tasks, len(tasks)})
		return string(out), err

	case "create":
		task, err := t.create(in.Name, in.Prompt, in.Repeat, in.Time, in.Scope, in.Permission, in.Unattended)
		if err != nil {
			return "", err
		}
		saved, err := store.Add(task)
		if err != nil {
			return "", err
		}
		out, _ := json.Marshal(saved)
		return string(out), nil

	case "toggle":
		id := strings.TrimSpace(in.ID)
		if id == "" || in.Enabled == nil {
			return "", errors.New("automation_manage.toggle needs id (from op=list) and enabled (true resumes, false pauses)")
		}
		if err := store.SetEnabled(id, *in.Enabled); err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return "", fmt.Errorf("automation_manage: no automation with id %q; call op=list to find ids", id)
			}
			return "", err
		}
		out, _ := json.Marshal(struct {
			ID      string `json:"id"`
			Enabled bool   `json:"enabled"`
		}{id, *in.Enabled})
		return string(out), nil

	case "delete":
		id := strings.TrimSpace(in.ID)
		if id == "" {
			return "", errors.New("automation_manage.delete needs id from op=list")
		}
		if err := store.Delete(id); err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return "", fmt.Errorf("automation_manage: no automation with id %q; call op=list to find ids", id)
			}
			return "", err
		}
		out, _ := json.Marshal(struct {
			ID      string `json:"id"`
			Deleted bool   `json:"deleted"`
		}{id, true})
		return string(out), nil
	}
	return "", errors.New("automation_manage: op must be one of list, create, toggle or delete")
}

// create validates the create arguments and binds the task to an explicit
// existing directory or the automations folder. The unattended policy stays an
// explicit field so a task always carries its stop condition.
func (t automationManage) create(name, prompt, repeat, clock, scope, permission, unattended string) (automation.Task, error) {
	name, prompt = strings.TrimSpace(name), strings.TrimSpace(prompt)
	if name == "" || prompt == "" {
		return automation.Task{}, errors.New("automation_manage.create needs both name and prompt; ask the user for whatever is missing")
	}
	permission = strings.ToLower(strings.TrimSpace(permission))
	switch permission {
	case "":
		permission = automation.PermFull
	case automation.PermFull, automation.PermAsk:
	default:
		return automation.Task{}, fmt.Errorf("automation_manage: permission must be yolo or ask, got %q", permission)
	}
	unattended = strings.ToLower(strings.TrimSpace(unattended))
	switch unattended {
	case "":
		unattended = automation.AutoFirst
	case automation.AutoFirst, automation.AutoStop:
	default:
		return automation.Task{}, fmt.Errorf("automation_manage: unattended must be default-first or stop, got %q", unattended)
	}
	scope, err := t.resolveScope(scope)
	if err != nil {
		return automation.Task{}, err
	}
	if info, err := os.Stat(scope); err != nil || !info.IsDir() {
		return automation.Task{}, fmt.Errorf("automation_manage: scope %q is not an existing directory", scope)
	}
	return automation.Task{
		Name:       name,
		Prompt:     prompt,
		Repeat:     strings.ToLower(strings.TrimSpace(repeat)),
		Time:       strings.TrimSpace(clock),
		Scope:      scope,
		Permission: permission,
		Unattended: unattended,
	}, nil
}

// resolveScope turns the optional scope into a workspace root: empty means the
// automations folder under the state root (never the project the chat happens
// to sit in), and a relative path resolves against the session workspace so
// the task stays anchored to a real project directory.
func (t automationManage) resolveScope(scope string) (string, error) {
	scope = strings.TrimSpace(scope)
	if scope == "" {
		return automation.DefaultWorkspace()
	}
	scope = resolveIn(t.workDir, scope)
	if scope == "" {
		return "", errors.New("automation_manage: scope is empty")
	}
	if abs, err := filepath.Abs(scope); err == nil {
		scope = abs
	}
	return scope, nil
}
