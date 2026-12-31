package control

import (
	"errors"
	"fmt"
	"log/slog"
	"time"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
)

// ClearPlanTodos empties the canonical task list when the person dismisses a
// plan the model no longer follows. A local-only empty todo_write call and its
// result are appended to the transcript, so a later load rebuilds an empty
// list instead of reviving old steps; provider requests strip local-only
// records, so the model never sees this bookkeeping.
func (c *Controller) ClearPlanTodos() error {
	if c.executor == nil {
		return errors.New("plan: no active session")
	}
	c.snapshotMu.Lock()
	defer c.snapshotMu.Unlock()
	sess := c.executor.Session()
	if sess == nil {
		return nil
	}
	id := fmt.Sprintf("plan-clear-%d", time.Now().UnixNano())
	sess.Add(provider.Message{Role: provider.RoleAssistant, LocalOnly: true,
		ToolCalls: []provider.ToolCall{{ID: id, Name: "todo_write", Arguments: `{"todos":[]}`}}})
	sess.Add(provider.Message{Role: provider.RoleTool, LocalOnly: true, ToolCallID: id, Name: "todo_write",
		Content: "task list cleared by the user"})
	c.executor.RebuildTodoState()
	c.mu.Lock()
	path := c.sessionPath
	c.mu.Unlock()
	if path != "" {
		if err := sess.SaveRewrite(path); err != nil {
			slog.Warn("controller: save cleared plan", "err", err)
		}
	}
	t := event.Tool{ID: id, Name: "todo_write", Args: `{"todos":[]}`, ReadOnly: true, Issuer: event.IssuedByHost}
	c.sink.Emit(event.Event{Kind: event.ToolDispatch, Tool: t})
	t.Output = "task list cleared by the user"
	c.sink.Emit(event.Event{Kind: event.ToolResult, Tool: t})
	return nil
}
