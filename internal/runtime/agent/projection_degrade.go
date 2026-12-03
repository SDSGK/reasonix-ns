package agent

import (
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/state/sessionstore"
)

// maxPriorProjections is how many older folds the sidecar keeps. A generation
// chain this long covers the case a rewrite actually produces — the change
// lands after the last fold's covered prefix but inside the one before it —
// without turning the sidecar into a history of summaries.
const maxPriorProjections = 3

// priorProjectionChain returns the generations to keep behind a newly
// installed fold, newest first. The fold being replaced goes first: it is the
// one most likely to still describe the history.
func priorProjectionChain(replaced sessionstore.ContextProjection, older []sessionstore.ContextProjection) []sessionstore.ContextProjection {
	chain := make([]sessionstore.ContextProjection, 0, maxPriorProjections)
	if len(replaced.Messages) > 0 {
		chain = append(chain, replaced)
	}
	for _, p := range older {
		if len(chain) >= maxPriorProjections {
			break
		}
		chain = append(chain, p)
	}
	return chain
}

// degradedProjection finds the newest older fold that still describes
// exactly the history it covered, and where it sits in the chain. A fold
// goes stale when the history behind it is rewritten; the generations
// before it covered less, so a change that landed after their covered
// prefix leaves them intact.
func degradedProjection(st sessionstore.CompactionState, msgs []provider.Message) (sessionstore.ContextProjection, int, bool) {
	for i, prior := range st.PriorProjections {
		n := prior.CoveredCount
		if len(prior.Messages) == 0 || n <= 0 || n > len(msgs) {
			continue
		}
		if prior.CoveredPrefixHash == "" {
			continue
		}
		if sessionstore.CoveredPrefixHash(msgs, n) != prior.CoveredPrefixHash {
			continue
		}
		return prior, i, true
	}
	return sessionstore.ContextProjection{}, 0, false
}

// degradedMemo remembers which older fold was found still valid. The answer
// holds until the history is rewritten or a new fold is installed, and the
// hash behind it is expensive on a long transcript, so it is not recomputed
// on every request.
type degradedMemo struct {
	rewriteVersion int
	generation     uint64
	index          int
	found          bool
}

// degradedProjectionFor is the cached form of degradedProjection. It
// answers for the same history the installed fold covers, so its result
// stands until that history is rewritten or a new fold replaces the
// chain.
func (a *contextWindow) degradedProjectionFor(st sessionstore.CompactionState, msgs []provider.Message, cacheKey string) (sessionstore.ContextProjection, bool) {
	if len(st.PriorProjections) == 0 || a.sess.conversation == nil {
		return sessionstore.ContextProjection{}, false
	}
	if !projectionLineageOK(st, cacheKey) {
		return sessionstore.ContextProjection{}, false
	}
	rewriteVersion := a.sess.conversation.RewriteVersion()
	if memo := a.sess.win.degraded.Load(); memo != nil &&
		memo.rewriteVersion == rewriteVersion && memo.generation == st.Generation {
		if !memo.found {
			return sessionstore.ContextProjection{}, false
		}
		return st.PriorProjections[memo.index], true
	}
	prior, index, found := degradedProjection(st, msgs)
	a.sess.win.degraded.Store(&degradedMemo{
		rewriteVersion: rewriteVersion, generation: st.Generation, index: index, found: found,
	})
	if !found {
		return sessionstore.ContextProjection{}, false
	}
	return prior, true
}

// announceDegradedFold says that the newest saved fold stopped matching and
// an older one is carrying the request instead. It is not the widening
// notice: the whole history is not being sent, so that notice would be a lie.
func (a *contextWindow) announceDegradedFold() {
	a.sess.win.compactionMu.Lock()
	already := a.sess.win.checkpointState == string(ProjectionDropDegraded)
	a.sess.win.checkpointState = string(ProjectionDropDegraded)
	a.sess.win.compactionMu.Unlock()
	if already {
		return
	}
	a.svc.sink.Emit(event.Event{Kind: event.Notice, Level: event.LevelWarn,
		Code: event.NoticeCodeFoldDegradedHistory, Text: FoldDegradedNoticeText})
}
