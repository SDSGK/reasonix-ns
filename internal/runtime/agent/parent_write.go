// parent_write.go — what the conversation's own write holds while it runs.
package agent

import (
	"context"
	"encoding/json"

	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/writeclaim"
)

// reserveParentWrite holds write claims for the duration of a parent write tool
// call, and is a no-op for a subagent, a read, or a non-write tool. It waits out
// a background run writing the same path instead of refusing: the child is over
// in a moment, and a refusal costs the conversation a turn.
func (a *Agent) reserveParentWrite(ctx context.Context, runTool tool.Tool, args json.RawMessage, readOnly bool, declared []string) (release func(), err error) {
	noop := func() {}
	if a == nil || a.svc.writeScheduler == nil || a.subagentDepth > 0 || readOnly || runTool == nil {
		return noop, nil
	}
	if len(declared) > 0 {
		return a.reserveDeclaredWrite(ctx, declared)
	}
	name := runTool.Name()
	if !parentWriteGuardTarget(name) {
		return noop, nil
	}
	claim, err := a.parentToolWriteReservation(runTool, args)
	if err != nil {
		return noop, err
	}
	return a.svc.writeScheduler.ReserveWriteFor(ctx, writeclaim.WriteRequest{
		Paths: claim, Role: writeclaim.RoleParent, WaitFor: writeclaim.ParentWriteWait(),
	})
}
