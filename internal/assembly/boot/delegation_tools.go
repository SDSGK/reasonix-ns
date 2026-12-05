package boot

import (
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/delegation"
	"reasonix/internal/runtime/writeclaim"
)

// A spawn batch cannot declare write paths, and dispatched batches stack, so a
// session that bounded its sub-agents at all keeps its own pool. One that
// bounded nothing still runs dispatched sub-agents through a conservative
// pool: an unbounded one is what opens dozens of provider requests at once.
const (
	spawnDefaultMaxTotal   = 4
	spawnDefaultMaxWriters = 2
)

func spawnScheduler(session *writeclaim.SubagentScheduler) *writeclaim.SubagentScheduler {
	if total, _ := session.Limits(); total > 0 {
		return session
	}
	return writeclaim.NewSubagentScheduler(spawnDefaultMaxTotal, spawnDefaultMaxWriters)
}

func addDelegationTools(reg *tool.Registry, runner *delegation.Runner, store *delegation.SubagentStore, root string) {
	reg.Add(delegation.NewSpawner(runner))
	reg.Add(delegation.NewSubagentResultTool(store, root))
}
