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
//
// The ceiling is high on purpose. A dispatched batch is the one place where
// parallelism is what the caller asked for: a ceiling of four turns "run these
// in parallel" into "run these four at a time", and the rest sit in a queue
// that reads like a stalled batch. Sixteen still bounds what a runaway batch
// can open, and a session that wants another number sets
// agent.max_subagent_concurrency.
//
// The writer ceiling is what bounds how many of them write at once. A strict
// writer holds the whole workspace, so the claims themselves keep writers
// apart and this count rarely binds; an optimistic one holds only the path it
// is writing, and there the count is what would serialise them — which is why
// the conservative pool drops it and lets the total bound the batch instead.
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
