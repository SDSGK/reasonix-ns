package control

import (
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/state/sessionstore"
)

func planClearController(t *testing.T) (*Controller, *agent.Agent, string) {
	t.Helper()
	dir := testenv.TempDir(t)
	path := filepath.Join(dir, "plan.jsonl")
	exec := agent.New(&turnIdentityProvider{}, tool.NewRegistry(), sessionstore.NewSession("sys"), agent.Options{}, event.Discard)
	c := New(Options{Runner: exec, Executor: exec, Sink: event.Discard, WorkspaceRoot: dir, SessionDir: dir, SessionPath: path})
	t.Cleanup(func() { c.Close(); c.autosaveWG.Wait() })
	return c, exec, path
}

func seedTodoHistory(a *agent.Agent) {
	sess := a.Session()
	sess.Add(provider.Message{Role: provider.RoleUser, Content: "do the plan"})
	sess.Add(provider.Message{Role: provider.RoleAssistant, ToolCalls: []provider.ToolCall{{ID: "w1", Name: "todo_write",
		Arguments: `{"todos":[{"content":"Step one","status":"in_progress"},{"content":"Step two","status":"pending"}]}`}}})
	sess.Add(provider.Message{Role: provider.RoleTool, ToolCallID: "w1", Name: "todo_write", Content: "Todos updated: 2 total"})
	a.RebuildTodoState()
}

func TestClearPlanTodosEmptiesTheListAcrossReload(t *testing.T) {
	c, exec, path := planClearController(t)
	seedTodoHistory(exec)
	if got := c.Todos(); len(got) != 2 {
		t.Fatalf("before clear todos = %+v, want 2", got)
	}
	if err := c.ClearPlanTodos(); err != nil {
		t.Fatal(err)
	}
	if got := c.Todos(); len(got) != 0 {
		t.Fatalf("after clear todos = %+v, want empty", got)
	}
	// A fresh load rebuilds from the saved transcript and must stay empty.
	reloaded, err := sessionstore.LoadSession(path)
	if err != nil {
		t.Fatal(err)
	}
	again := agent.New(&turnIdentityProvider{}, tool.NewRegistry(), reloaded, agent.Options{}, event.Discard)
	again.RebuildTodoState()
	if got := again.CanonicalTodoState(); len(got) != 0 {
		t.Fatalf("after reload todos = %+v, want empty (clear must be durable)", got)
	}
	// The clear record stays out of what the model reads.
	for _, m := range provider.ModelMessages(reloaded.Snapshot()) {
		if strings.Contains(m.Content, "task list cleared by the user") {
			t.Fatal("local-only clear record leaked into the model messages")
		}
	}
}

func TestClearPlanTodosIsFriendlyWithoutAnExecutor(t *testing.T) {
	c := New(Options{Sink: event.Discard})
	if err := c.ClearPlanTodos(); err == nil {
		t.Fatal("ClearPlanTodos without an executor should report that there is no session")
	}
}
