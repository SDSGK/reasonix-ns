package delegation

import (
	"strings"
	"sync"
	"time"

	"reasonix/internal/contract/event"
)

// A child's progress reaches the parent as ToolProgress on the reserved
// sub-agent channels: the status channel carries the phase, the reasoning and
// text channels carry bounded deltas.
//
// The child's own reasoning is never forwarded as a bare event.
const (
	// A delta is sent when it is old enough or big enough. A child that
	// streams a thought every few milliseconds would otherwise flood the
	// parent's event stream with thousands of tiny updates.
	childProgressInterval = 120 * time.Millisecond
	childProgressMinBytes = 64
	// One delta is bounded, so a long thought arrives in pieces rather than
	// as one enormous event.
	childProgressMaxChars = 2000
)

// The phases the parent's frontend reads. They are the ones the contract
// names; a phase outside this set is not one the parent can place.
const (
	// A dispatched run says so before it works: the parent would otherwise read
	// the silence before the first phase as a run that never started. It is not
	// yet waiting for anything — the slot may be free — so it is named apart
	// from a run that is actually queued.
	childPhaseDispatched = "dispatched"
	childPhaseQueued     = "queued"
	childPhaseRunning    = "running"
	childPhaseReasoning  = "reasoning"
	childPhaseResponding = "responding"
	childPhaseTool       = "tool"
	childPhaseRetrying   = "retrying"
	childPhaseCompleted  = "completed"
	childPhaseFailed     = "failed"
	childPhaseCancelled  = "cancelled"
)

// The phases a waiting run names its wait by. A run that waits says which
// bound held it, so a reader can tell "no slot left" from "another writer has
// the workspace" instead of seeing one undifferentiated queue.
const (
	childPhaseQueuedSlots   = "queued:slots"
	childPhaseQueuedWriters = "queued:writers"
	childPhaseQueuedClaim   = "queued:claim"
)

// childProgress is one child's live preview: the phase it is in, and the
// deltas it has produced but not yet sent.
type childProgress struct {
	sessionID string
	parentID  string
	prefix    string
	parent    event.Sink
	profile   *event.Profile

	mu sync.Mutex
	// phase is the phase the parent was last told about.
	phase string
	// lastAt is when the last delta went out, so the next one can wait.
	lastAt time.Time
	// pending holds the deltas that have not been sent yet, per channel.
	pending map[string]*strings.Builder
}

func newChildProgress(sessionID, parentID, prefix string, parent event.Sink, profile *event.Profile) *childProgress {
	return &childProgress{
		sessionID: sessionID,
		parentID:  parentID,
		prefix:    prefix,
		parent:    parent,
		profile:   profile,
		pending:   map[string]*strings.Builder{},
	}
}

// notePhase tells the parent the phase changed. A phase that has not changed
// says nothing new, so it is not sent.
//
// What is still buffered goes out first: the words the child said before the
// phase moved are part of the phase it is leaving, not of the one it is in.
func (p *childProgress) notePhase(phase string) {
	p.mu.Lock()
	if p.phase == phase {
		p.mu.Unlock()
		return
	}
	p.phase = phase
	p.mu.Unlock()

	p.flush()
	p.emit(event.Tool{
		ID:       p.prefix,
		ParentID: p.parentID,
		Name:     event.SubagentProgressStatusName,
		Output:   phase,
		Profile:  p.profile,
	})
}

// noteDelta accumulates a piece of thinking or answer, and sends it when it is
// old enough or big enough to be worth an event.
func (p *childProgress) noteDelta(channel, text string) {
	if text == "" {
		return
	}
	p.mu.Lock()
	buf, ok := p.pending[channel]
	if !ok {
		buf = &strings.Builder{}
		p.pending[channel] = buf
	}
	buf.WriteString(text)
	size := buf.Len()
	ready := size >= childProgressMinBytes || time.Since(p.lastAt) >= childProgressInterval
	if !ready {
		p.mu.Unlock()
		return
	}
	payload := buf.String()
	buf.Reset()
	p.lastAt = time.Now()
	p.mu.Unlock()

	p.emitDelta(channel, payload)
}

// flush sends whatever is pending, so the last words of a thought are not
// left behind when the child moves on to the next phase.
func (p *childProgress) flush() {
	p.mu.Lock()
	channels := make([]string, 0, len(p.pending))
	for channel, buf := range p.pending {
		if buf.Len() == 0 {
			continue
		}
		channels = append(channels, channel)
	}
	p.mu.Unlock()
	for _, channel := range channels {
		p.mu.Lock()
		buf := p.pending[channel]
		payload := buf.String()
		buf.Reset()
		p.lastAt = time.Now()
		p.mu.Unlock()
		if payload != "" {
			p.emitDelta(channel, payload)
		}
	}
}

// emitDelta sends one bounded piece of text.
func (p *childProgress) emitDelta(channel, payload string) {
	tool := event.Tool{
		ID:       p.prefix,
		ParentID: p.parentID,
		Name:     channel,
		Output:   payload,
	}
	if len(payload) > childProgressMaxChars {
		tool.Output = payload[:childProgressMaxChars]
		tool.Bound = event.OutputBound{
			Kind:      event.BoundTruncated,
			Bytes:     len(payload),
			KeptBytes: childProgressMaxChars,
		}
	}
	p.emit(tool)
}

// finish tells the parent the child is done, and how long it took.
func (p *childProgress) finish(phase string, took time.Duration) {
	p.flush()
	p.mu.Lock()
	p.phase = phase
	p.mu.Unlock()

	p.emit(event.Tool{
		ID:         p.prefix,
		ParentID:   p.parentID,
		Name:       event.SubagentProgressStatusName,
		Output:     phase,
		DurationMs: took.Milliseconds(),
		Profile:    p.profile,
	})
}

// emit hands one progress event to the parent, named for the session that owns
// the call: every window of the workspace is handed the same stream.
func (p *childProgress) emit(tool event.Tool) {
	if p.parent == nil {
		return
	}
	tool.SessionID = p.sessionID
	p.parent.Emit(event.Event{Kind: event.ToolProgress, Tool: tool})
}
