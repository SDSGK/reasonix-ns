package agent

import (
	"sync"
	"sync/atomic"
	"time"

	"reasonix/internal/state/sessionstore"
)

// windowState is what the context window owns for one conversation: the
// installed projection, the compaction in flight, and the latches the
// pressure notices keep. It restarts with the conversation.
type windowState struct {
	// coveredHash remembers the folded prefix's fingerprint under the rewrite
	// counter that makes it valid; gauges read it off the run loop.
	coveredHash atomic.Pointer[coveredHashMemo]
	// degraded remembers which older fold still describes the history, so a
	// widened request does not re-hash a long transcript to find out.
	degraded atomic.Pointer[degradedMemo]
	// compactionMu guards projection snapshots/install and the in-memory sidecar
	// generation. Network summarization never runs while this lock is held.
	compactionMu sync.Mutex
	// compactionRunMu singleflights the expensive summary transaction without
	// holding the session lock during network I/O.
	compactionRunMu sync.Mutex
	compaction      compactionProgress
	compactionState sessionstore.CompactionState
	// lastExplicitFold is when the last model-requested fold ran. A model that
	// learns to like the fold tool calls it every few minutes, and each fold
	// spends the prefix cache; the gap keeps the tool for folds that earn one.
	lastExplicitFold time.Time
	cacheState       string // legacy resume telemetry; never provider-visible
	// checkpointState is rebound by preflight with path, so reset leaves it
	// to its owner rather than blanking it.
	checkpointState string // none|restored|applied; runtime-only
}

// reset rebinds the window to a new conversation. checkpointState is left to
// preflight, which rebinds it with the transcript path.
func (w *windowState) reset() {
	// Keyed on a rewrite counter that restarts with the new transcript, so a
	// carried-over entry could answer for history this session never had.
	w.coveredHash.Store(nil)
	// The older fold this remembers describes the conversation being replaced.
	w.degraded.Store(nil)
	w.compactionMu.Lock()
	w.compactionState = sessionstore.CompactionState{} // lineage change; disk reloaded on Resume
	w.cacheState = CacheStateUnknown
	w.lastExplicitFold = time.Time{}
	w.compactionMu.Unlock()
	w.compaction.restart()
}
