package boot

import (
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/delegation"
	"reasonix/internal/runtime/writeclaim"
)

// A dispatch batch cannot declare write paths, and dispatched batches stack, so
// an unbounded session still gets a conservative pool: unbounded is what opens
// dozens of provider requests. Sixteen is high on purpose, and a session wanting
// another number sets agent.max_subagent_concurrency. An optimistic claim holds
// only its own path, so dropping the writer ceiling lets several run at once.
const (
	spawnDefaultMaxTotal   = 16
	spawnDefaultMaxWriters = 2
)

func spawnScheduler(session *writeclaim.SubagentScheduler, optimistic bool) *writeclaim.SubagentScheduler {
	if total, _ := session.Limits(); total > 0 {
		return session
	}
	if optimistic {
		return writeclaim.NewSubagentScheduler(spawnDefaultMaxTotal, 0)
	}
	return writeclaim.NewSubagentScheduler(spawnDefaultMaxTotal, spawnDefaultMaxWriters)
}

func addDelegationTools(reg *tool.Registry, runner *delegation.Runner, store *delegation.SubagentStore, root string) {
	reg.Add(delegation.NewSpawner(runner))
	reg.Add(delegation.NewSubagentResultTool(store, root))
}
