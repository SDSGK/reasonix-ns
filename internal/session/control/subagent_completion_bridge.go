// subagent_completion_bridge.go — a dispatched sub-agent that finishes gives
// its parent session a word, the same way a terminal background job does.
package control

import (
	"fmt"
	"strings"

	"reasonix/internal/runtime/delegation"
	"reasonix/internal/state/sessioninbox"
)

// hostSubagentSource labels inbox items the runtime authored to report a
// finished sub-agent. It is deliberately separate from hostContinuationSource:
// a stuck background-job continuation must not swallow later sub-agent reports
// (and vice versa) — the sticky gate is per source, not host-wide.
const hostSubagentSource = "host:subagent"

// observeSubagents registers the controller as the runner's completion
// observer. It is called where the controller is assembled, after the runner
// exists, so a model switch that rebuilds both re-registers on the new runner.
func (c *Controller) ObserveSubagents(runner *delegation.Runner) {
	if runner == nil {
		return
	}
	runner.SetCompletionObserver(c)
}

// OnSubagentFinished implements delegation.CompletionObserver. The report is
// deliberately (b) semantics: it says only that a run finished and hands the
// model the ref to read if it cares. It does not inject the result or tell the
// model to continue — a sub-agent may have been exploratory, and deciding what
// to do with it is the model's job.
//
// EnqueueHostContinuation already carries the two compatible behaviours: a
// live turn receives the report as guidance (steer); an idle one is opened as
// a fresh turn by the dispatcher. No explicit running/stopped branch is needed.
func (c *Controller) OnSubagentFinished(ev delegation.RunFinished) {
	if c == nil {
		return
	}
	// A run whose parent is a different session keeps its report until that
	// session is the one serving — the same rule OnJobCompletion applies.
	if parent := strings.TrimSpace(ev.ParentSession); parent != "" && parent != c.parentSessionID() {
		return
	}
	if c.SessionPath() == "" {
		// No durable inbox (headless run/e2ebench): nothing can own the report.
		return
	}
	display, submit := subagentCompletionTexts(ev)
	if submit == "" {
		return
	}

	c.subagentMu.Lock()
	defer c.subagentMu.Unlock()

	// A burst of finishes is one interruption, not one per run. If a report
	// for this session is still queued, fold the new fact into it rather than
	// opening another turn — but never fold across sessions.
	if id, ok := c.pendingSubagentReport(); ok {
		if _, err := c.AppendInboxItem(id, display, ev.Ref, nil); err == nil {
			return
		}
		// Append failed (e.g. the item was consumed between read and write):
		// fall through and open a fresh report instead of dropping the fact.
	}

	_, _ = c.EnqueueHostContinuation(InboxRequest{
		Display:     display,
		Submit:      submit,
		Source:      hostSubagentSource,
		Idempotency: ev.Ref + ":" + string(ev.Status),
	})
}

// pendingSubagentReport finds a still-unread sub-agent report for this session.
// Consumed and running items are past the point where folding helps: a report
// already being delivered cannot be edited, and a later finish deserves its
// own turn. Like hostContinuationPending, this is per source by construction.
func (c *Controller) pendingSubagentReport() (string, bool) {
	for _, it := range c.InboxSnapshot().Items {
		if it.Source != hostSubagentSource {
			continue
		}
		switch it.State {
		case sessioninbox.StateQueued, sessioninbox.StateUncertain:
			return it.ID, true
		}
	}
	return "", false
}

// subagentCompletionTexts renders the (b) report in two forms: a plain line
// for the queue/transcript and a tagged block for the model. The model-facing
// text names read_subagent_result but stops short of "continue the work" —
// that imperative would turn a report back into an instruction.
func subagentCompletionTexts(ev delegation.RunFinished) (display, submit string) {
	ref := strings.TrimSpace(ev.Ref)
	if ref == "" {
		return "", ""
	}
	tag := ref
	if title := strings.TrimSpace(ev.Title); title != "" {
		tag = fmt.Sprintf("%s (%s)", ref, title)
	}
	display = fmt.Sprintf("%s — %s", tag, ev.Status)
	var b strings.Builder
	b.WriteString("<background-subagents>\n")
	b.WriteString(display + "\n")
	b.WriteString("</background-subagents>\n\n")
	b.WriteString("A sub-agent you started has finished. Read its result with read_subagent_result(ref=\"" + ref + "\"), " +
		"then decide whether it changes what you are doing. Do not redo what it already did.")
	return display, b.String()
}
