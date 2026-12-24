package agent

import (
	"context"
	"encoding/json"
	"time"

	"reasonix/internal/contract/delivery"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/safety/evidence"
	"reasonix/internal/safety/permission"
)

// batchRun is the state one provider tool-call batch shares while it runs:
// the calls themselves, what each produced, and the barriers that decide
// which calls still run after an earlier one failed.
type batchRun struct {
	agent *Agent
	ctx   context.Context
	turn  *turnRuntime

	calls     []provider.ToolCall
	results   []string
	outcomes  []toolOutcome
	durations []int64
	startedAt []int64

	surfaceWriters []bool
	// Project files changed by bash calls (scripts included), by call index.
	bashFiles [][]delivery.File

	completedStepInBatch bool
	cancelled            bool
	mutationBatchStop    bool
}

// executeCall runs one call of the batch and records what it produced.
func (r *batchRun) executeCall(i int) {
	t, _, ambiguous := r.agent.svc.tools.ResolveCall(r.calls[i].Name)
	known := t != nil && len(ambiguous) == 0
	writer := known && !t.ReadOnly()
	r.surfaceWriters[i] = writer
	start := time.Now()
	r.startedAt[i] = start.UnixMilli()
	if r.calls[i].Name == "complete_step" && r.completedStepInBatch {
		output := "blocked: only one successful complete_step is allowed per tool-call round. Continue from the newly promoted in_progress todo in the next round instead of batching sign-offs."
		r.outcomes[i] = toolOutcome{output: output, blocked: true, errMsg: "blocked: complete_step sign-offs must be serial"}
		if r.agent.task.ledger != nil {
			r.agent.task.ledger.Record(evidence.ReceiptFromToolCall(r.calls[i].Name, json.RawMessage(r.calls[i].ExecutionArguments()), false, evidence.ToolFacts{ReadOnly: true}))
		}
		r.durations[i] = time.Since(start).Milliseconds()
		r.results[i] = output
		return
	}
	// Bash can run a script that edits project files; diff git's working tree
	// around the call so those files reach the delivery card.
	isBash := r.calls[i].ResolvedName == "bash" || r.calls[i].Name == "bash"
	var bashBefore gitStatusSnapshot
	if isBash && r.agent.svc.changes != nil {
		bashBefore = snapshotGitStatus(r.ctx, r.agent.svc.changes.root)
		r.agent.svc.changes.captureBaseline(bashBefore.paths())
	}
	r.outcomes[i] = r.agent.executeOne(r.ctx, r.turn, r.calls[i])
	var bashFiles []delivery.File
	if isBash && r.outcomes[i].errMsg == "" && bashBefore != nil {
		after := snapshotGitStatus(r.ctx, r.agent.svc.changes.root)
		touched := changedGitPaths(bashBefore, after)
		bashFiles = bashDeliveries(r.agent.svc.changes, bashBefore, touched)
		if len(bashFiles) > 0 {
			if len(r.bashFiles) == 0 {
				r.bashFiles = make([][]delivery.File, len(r.calls))
			}
			r.bashFiles[i] = bashFiles
			r.agent.svc.changes.publish(r.agent.svc.sink)
		}
	}
	if p := r.outcomes[i].preview; p != nil {
		r.calls[i].Diff, r.calls[i].Added, r.calls[i].Removed = p.Diff, p.Added, p.Removed
	}
	if r.outcomes[i].executed {
		r.surfaceWriters[i] = r.outcomes[i].workspaceMutation != nil
	}
	if r.outcomes[i].resolved {
		readOnly := r.outcomes[i].resolvedReadOnly
		r.calls[i].ResolvedName = r.outcomes[i].resolvedName
		r.calls[i].CapabilityID = r.outcomes[i].capabilityID
		r.calls[i].ResolvedReadOnly = &readOnly
		r.surfaceWriters[i] = !readOnly
	}
	if r.calls[i].Name == "complete_step" && r.outcomes[i].errMsg == "" {
		r.completedStepInBatch = true
	}
	r.durations[i] = time.Since(start).Milliseconds()
	r.results[i] = r.outcomes[i].output
}

// finalize publishes a call's resolution once the call has run.
func (r *batchRun) finalize(i int) {
	if r.calls[i].ResolvedReadOnly != nil {
		r.agent.sess.conversation.UpdateToolCallResolution(r.calls[i])
		r.agent.emitResolvedToolDispatch(r.calls[i], r.outcomes[i].resolvedProfile)
	}
}

// markCancelled closes out the calls a cancellation reached before they ran.
func (r *batchRun) markCancelled(start int) {
	markCancelledFrom(r.ctx, start, r.calls, r.results, r.outcomes)
	r.cancelled = true
}

// markDependencySkipped fills the calls a failed change covers.
func (r *batchRun) markDependencySkipped(start int, level barrierLevel) {
	r.agent.mutationDependencyBarrier.Store(int32(level))
	for j := start; j < len(r.calls); j++ {
		if r.results[j] != "" {
			continue
		}
		if out, ok := r.agent.barrierSkip(r.calls[j], level); ok {
			r.results[j], r.outcomes[j], r.durations[j] = out.output, out, 0
		}
	}
	r.mutationBatchStop = true
}

// dispatch runs the batch's calls: contiguous read-only calls fan out across
// goroutines while unknown and writer calls run serially, so write/read
// ordering stays provider-ordered.
func (r *batchRun) dispatch(scheduled []provider.ToolCall, barrier int) {
	for _, batch := range partitionToolCalls(r.ctx, r.agent.svc.tools, scheduled) {
		if r.ctx.Err() != nil {
			r.markCancelled(batch.start)
			break
		}
		if batch.parallel && batch.end-batch.start > 1 {
			// Parallel segments are read-only by construction; no mutation barrier.
			ranUntil := runParallel(r.ctx, batch.start, batch.end, r.executeCall)
			for i := batch.start; i < ranUntil; i++ {
				r.finalize(i)
			}
			// After parallel execution completes, check if context was cancelled.
			// The individual tool executions should have detected ctx.Done(), but
			// we verify here to ensure we don't continue to subsequent batches.
			if r.ctx.Err() != nil {
				r.markCancelled(ranUntil)
				break
			}
			continue
		}
		for i := batch.start; i < batch.end; i++ {
			// Before executing the next tool, check if context was cancelled.
			// This prevents starting new tools when a previous tool's execution
			// triggered cancellation.
			if r.ctx.Err() != nil {
				r.markCancelled(i)
				break
			}
			if r.mutationBatchStop {
				// Fill dependency skips for remaining mutating/verify calls, then
				// allow any residual read-only diagnosis to run individually.
				if r.results[i] != "" {
					continue
				}
				t, _, ambiguous := r.agent.svc.tools.ResolveCall(r.calls[i].Name)
				known := t != nil && len(ambiguous) == 0
				readOnly := known && t.ReadOnly()
				if r.calls[i].Name == "bash" && permission.BashCommandIsReadOnly(json.RawMessage(r.calls[i].ExecutionArguments())) {
					readOnly = true
				}
				isVerification := r.calls[i].Name == "bash" && evidence.IsDeliveryVerificationCommand(bashCommandFromArgs(json.RawMessage(r.calls[i].ExecutionArguments())))
				mutates := evidence.ToolCallMutates(r.calls[i].Name, json.RawMessage(r.calls[i].ExecutionArguments()), readOnly)
				if mutates || isVerification {
					r.markDependencySkipped(i, barrierFull)
					// markDependencySkipped fills this index; move on.
					if r.results[i] != "" {
						continue
					}
				}
			}
			if r.results[i] != "" {
				// Pre-filled dependency skip.
				r.finalize(i)
				continue
			}
			r.executeCall(i)
			r.finalize(i)
			if r.outcomes[i].endsRound { // a barrier substituted in after the scan
				markDeferredAfterDecision(i+1, r.calls, r.results, r.outcomes, r.durations)
				r.cancelled = true
				break
			}
			// Mutation/verification failure barrier for the rest of this batch.
			if level := batchFailureBarrier(r.agent, r.calls[i], r.outcomes[i]); level != barrierNone {
				r.mutationBatchStop = true
				r.markDependencySkipped(i+1, level)
			}
			// After each tool execution, also check if the context was cancelled.
			// If so, stop executing remaining tools and return immediately so
			// the agent loop can detect the cancellation and exit.
			if r.ctx.Err() != nil {
				r.markCancelled(i + 1)
				break
			}
		}
		if r.cancelled {
			break
		}
	}
	markDeferredAfterDecision(barrier+1, r.calls, r.results, r.outcomes, r.durations)
}

// emitCards publishes one ToolResult event per call, in call order.
func (r *batchRun) emitCards(ctx context.Context) {
	for i, c := range r.calls {
		o := r.outcomes[i]
		t, _, ambiguous := r.agent.svc.tools.ResolveCall(c.Name)
		ok := t != nil && len(ambiguous) == 0
		// The call has run by now: capture what it actually wrote and publish
		// the conversation's net. Observing at dispatch time read the file
		// before it changed, so the net was always empty and no frame went out.
		if o.executed && !o.blocked && o.errMsg == "" {
			r.agent.svc.changes.observeDispatch(r.agent.svc.tools, c, r.agent.svc.sink)
		}
		readOnly := ok && t.ReadOnly()
		if c.ResolvedReadOnly != nil {
			readOnly = *c.ResolvedReadOnly
		}
		tr := event.Tool{
			ID:                    c.ID,
			Name:                  c.Name,
			Args:                  c.ExecutionArguments(),
			ArgumentNormalization: c.ArgumentNormalization,
			ResolvedName:          c.ResolvedName,
			CapabilityID:          c.CapabilityID,
			Output:                o.output, Images: o.images, Videos: shownVideos(o.videos, r.agent.nativeVideoModel()),
			Err: o.errMsg, RefusalCode: o.refusalCode, WorkspaceLease: o.workspaceLease,
			ReadOnly:   readOnly,
			Bound:      o.bound,
			DurationMs: r.durations[i],
			Execution:  toEventShellExecution(o.execution, r.durations[i]),
			Issuer:     event.IssuedByModel, Executed: o.executed,
		}
		manifest := o.output
		if o.rawOutput != "" {
			manifest = o.rawOutput
		}
		tr.Deliveries = delivery.Decode(c.ResolvedName, c.CapabilityID, o.errMsg != "" || !o.executed || o.blocked, manifest)
		if i < len(r.bashFiles) {
			tr.Deliveries = append(tr.Deliveries, r.bashFiles[i]...)
		}
		// The conversation's own net of changes rides with the delivery, so a
		// card can say what it changed without asking the filesystem what it
		// looks like now.
		if net := r.agent.svc.changes.summary(); len(net) > 0 && len(tr.Deliveries) > 0 {
			counts := make(map[string]sessionChange, len(net))
			for _, n := range net {
				counts[n.Path] = n
			}
			for i := range tr.Deliveries {
				if n, ok := counts[tr.Deliveries[i].Path]; ok {
					tr.Deliveries[i].Added = n.Added
					tr.Deliveries[i].Removed = n.Removed
					tr.Deliveries[i].Diff = n.Diff
				}
			}
		}
		if r.startedAt[i] > 0 {
			tr.StartedAt = r.startedAt[i]
			tr.EndedAt = r.startedAt[i] + r.durations[i]
			attachWorkspaceMutation(&tr, o.workspaceMutation)
		}
		r.agent.emitToolCard(ctx, c, tr, o.todoEcho)
		r.agent.emitToolOutcomeWarnings(o)
	}
}
