package control

import (
	"context"
	"fmt"
	"strings"

	"reasonix/internal/contract/event"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/runtime/delegation"
	"reasonix/internal/state/sessioninbox"
)

// ErrSubagentFinished is the refusal a run that has ended gives when it is
// talked to. It is the delegation layer's error, named here so a caller that
// holds only this package can recognise it.
var ErrSubagentFinished = delegation.ErrSubagentFinished

// ErrSubagentBusy is the refusal a run that is being worked on right now
// gives: it holds the run, so a second round cannot open it.
var ErrSubagentBusy = delegation.ErrSubagentBusy

// subagentRefKey is where a queued message keeps the run it is for: the queue
// carries text, and the text alone does not say which run it belongs to.
const subagentRefKey = "subagent_ref"

// SubagentTurn is what one continued turn of a sub-agent produced: the answer
// it gave and the files it read or wrote on the way there. A message that had
// to wait carries no answer yet: it says so, and names the queue entry that
// holds it.
type SubagentTurn struct {
	Ref    string
	Answer string
	Read   []string
	Wrote  []string
	// Queued says the message waits in the session queue instead of having
	// run: the turn that holds the session ends first.
	Queued bool
	// ItemID is the durable queue entry, so a waiting message can be taken
	// back before it runs.
	ItemID string
}

// SubagentRunner continues one of the session's sub-agent runs: the same
// transcript, one more turn. It is the delegation runner behind a narrow
// shape, so the control layer never reaches for a runner's knobs.
type SubagentRunner interface {
	Continue(ctx context.Context, ref, task string) (SubagentTurn, error)
}

// SubagentContinue runs one more turn of a sub-agent run this session owns. The
// run keeps its reference and transcript, and the boundary its first round ran
// under: a continuation may narrow it, never widen it. Only a run still working
// may be talked to; a finished one is refused (ErrSubagentFinished). A session
// mid-turn queues the message instead, and it reaches the run when that ends.
func (c *Controller) SubagentContinue(ctx context.Context, ref, input string) (SubagentTurn, error) {
	ref = strings.TrimSpace(ref)
	input = strings.TrimSpace(input)
	if ref == "" {
		return SubagentTurn{}, fmt.Errorf("subagent reference is required")
	}
	if input == "" {
		return SubagentTurn{}, fmt.Errorf("input is required")
	}
	if c.subagentRunner == nil {
		return SubagentTurn{}, fmt.Errorf("sub-agent continuation is not available in this session")
	}
	parent := c.parentSessionID()
	if parent == "" {
		return SubagentTurn{}, fmt.Errorf("this session has no identity yet")
	}
	c.mu.Lock()
	active, closed, rotating := c.gate.active(), c.gate.closed, c.gate.rotating
	c.mu.Unlock()
	if closed || rotating {
		// The session takes no turns at all right now, so a queued message
		// would wait for a turn that never comes.
		return SubagentTurn{}, ErrTurnRunning
	}
	if !active {
		return c.runSubagentTurn(ctx, ref, input)
	}
	return c.queueSubagentContinue(ref, input)
}

// runSubagentTurn opens one more turn of a sub-agent run. The child is this
// session's own child: it inherits the session id, so the store can prove the
// run belongs here, and depth zero, so a continuation adds no delegation layer
// of its own.
func (c *Controller) runSubagentTurn(ctx context.Context, ref, input string) (SubagentTurn, error) {
	ctx = agent.WithParentSession(ctx, c.parentSessionID())
	ctx = agent.WithToolCallContext(ctx, "subagent-continue:"+ref, c.subagentSink(), c, false)
	ctx = agent.WithSubagentDepth(ctx, 0)
	return c.subagentRunner.Continue(ctx, ref, input)
}

// queueSubagentContinue puts a message for a sub-agent run into the session
// queue, where it waits for the turn that holds the session to end. What the
// run itself refuses is refused here too: a run that has ended has nowhere to
// put the message, and a run this process is working on cannot open a second
// round.
func (c *Controller) queueSubagentContinue(ref, input string) (SubagentTurn, error) {
	if err := c.refuseUndeliverableSubagent(ref); err != nil {
		return SubagentTurn{}, err
	}
	rec, err := c.EnqueueInbox(InboxRequest{
		Intent:  sessioninbox.IntentSubagentContinue,
		Display: input,
		Raw:     input,
		Submit:  input,
		Source:  "subagent:" + ref,
		Extra:   map[string]string{subagentRefKey: ref},
	})
	if err != nil {
		return SubagentTurn{}, fmt.Errorf("%w: the message could not be queued: %w", ErrTurnRunning, err)
	}
	return SubagentTurn{Ref: ref, Queued: true, ItemID: rec.ItemID}, nil
}

// refuseUndeliverableSubagent refuses a message the run cannot take: one that
// has ended, and one this process is working on right now. A run the session
// cannot see is left to the runner, which knows the reason.
func (c *Controller) refuseUndeliverableSubagent(ref string) error {
	state, known := c.subagentRunState(ref)
	switch {
	case !known:
		return nil
	case state == delegation.RunRunning:
		return fmt.Errorf("%w: subagent reference %q", ErrSubagentBusy, ref)
	case state == delegation.RunInterrupted:
		// The record says the round is still open, so the message has
		// somewhere to land.
		return nil
	default:
		return fmt.Errorf("%w: subagent reference %q", ErrSubagentFinished, ref)
	}
}

// subagentRunState reports where the run stands, when the session can tell.
// A session that cannot see the run says nothing, and the runner decides.
func (c *Controller) subagentRunState(ref string) (delegation.RunState, bool) {
	if c.subagents == nil {
		return "", false
	}
	runs, err := c.SubagentRuns()
	if err != nil {
		return "", false
	}
	for _, run := range runs {
		if run.Ref == ref {
			return run.State, true
		}
	}
	return "", false
}

// submitSubagentContinueItem runs a queued message for a sub-agent run: the
// same continuation the panel asked for, opened now that the session is free.
// The caller holds the admission lock and has read the item already.
func (c *Controller) submitSubagentContinueItem(st *sessioninbox.Store, id string, env sessioninbox.PromptEnvelope, ignoringPause bool) (sessioninbox.InboxReceipt, error) {
	ref := strings.TrimSpace(env.Extra[subagentRefKey])
	text, images, block, err := applyInboxReferences(env)
	if err != nil {
		return sessioninbox.InboxReceipt{}, err
	}
	if block == "" && len(images) > 0 {
		block = "a message for a sub-agent run cannot carry a picture"
	}
	if block == "" && (ref == "" || strings.TrimSpace(text) == "") {
		block = "the queued message names no sub-agent run"
	}
	if block != "" {
		_ = st.SetState(id, sessioninbox.StateBlocked, block)
		return sessioninbox.InboxReceipt{}, fmt.Errorf("%w: %s", sessioninbox.ErrInvalidState, block)
	}
	run := func(ctx context.Context) error {
		_, err := c.runSubagentTurn(ctx, ref, strings.TrimSpace(text))
		return err
	}
	c.inbox.trackAdmission(id)
	defer c.inbox.untrackAdmission(id)
	claim := st.ClaimItem
	if ignoringPause {
		claim = st.ClaimItemOverPause
	}
	if err := claim(id); err != nil {
		return sessioninbox.InboxReceipt{}, err
	}
	result := c.submitPreparedInboxTurn(id, run)
	if result != turnStarted {
		if err := st.SetState(id, sessioninbox.StateQueued, ""); err != nil {
			_ = st.ForcePause(true, 1)
			return sessioninbox.InboxReceipt{}, err
		}
		return c.receiptForAdmissionResult(id, st, result), nil
	}
	return sessioninbox.InboxReceipt{
		ItemID:      id,
		Disposition: sessioninbox.DispositionStarted,
		Capacity:    st.Snapshot().Capacity,
	}, nil
}

// subagentSink forwards what the session must account for — the tokens a
// continuation spent — and keeps the rest out of the main conversation: the
// child's own transcript is where its work is read from.
func (c *Controller) subagentSink() event.Sink {
	return event.FuncSink(func(e event.Event) {
		if e.Kind == event.Usage && c.sink != nil {
			c.sink.Emit(e)
		}
	})
}
