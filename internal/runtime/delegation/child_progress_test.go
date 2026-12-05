package delegation

import (
	"strings"
	"testing"
	"time"

	"reasonix/internal/contract/event"
)

// progressCapture keeps every event the parent was handed.
type progressCapture struct{ events []event.Event }

func (c *progressCapture) Emit(e event.Event) { c.events = append(c.events, e) }

// progress returns the progress events the capture holds.
func (c *progressCapture) progress() []event.Event {
	var out []event.Event
	for _, e := range c.events {
		if e.Kind == event.ToolProgress {
			out = append(out, e)
		}
	}
	return out
}

// A child's thinking reaches the parent as a progress delta on the reserved
// channel, never as a bare reasoning event: the parent would read it as its
// own thinking and carry it into the parent's own transcript.
func TestChildThinkingReachesTheParentAsProgress(t *testing.T) {
	cap := &progressCapture{}
	sink := childSink("sess-a", "call_parent", 1, cap, &event.Profile{Model: "m", Effort: "high"})

	sink.Emit(event.Event{Kind: event.Reasoning, Text: "thinking about it"})
	sink.progress.flush()
	sink.Emit(event.Event{Kind: event.Text, Text: "the answer"})
	sink.progress.flush()

	for _, e := range cap.events {
		if e.Kind == event.Reasoning || e.Kind == event.Text {
			t.Fatalf("a bare %v reached the parent: %+v", e.Kind, e)
		}
	}

	var reasoning, text bool
	for _, e := range cap.progress() {
		if e.Tool.ParentID != "call_parent" {
			t.Fatalf("progress carries parent %q, want the parent's call id", e.Tool.ParentID)
		}
		if e.Tool.ID != "call_parent/1" {
			t.Fatalf("progress carries id %q, want the child card id", e.Tool.ID)
		}
		switch e.Tool.Name {
		case event.SubagentProgressReasoningName:
			reasoning = true
		case event.SubagentProgressTextName:
			text = true
		}
	}
	if !reasoning || !text {
		t.Fatalf("the child's thinking and answer did not both reach the parent: reasoning=%v text=%v", reasoning, text)
	}
}

// The phase a child is in is told once per change: a phase that has not
// changed says nothing new.
func TestChildPhaseIsSentOnChangeOnly(t *testing.T) {
	cap := &progressCapture{}
	sink := childSink("sess-a", "call_parent", 0, cap, nil)

	sink.progress.notePhase(childPhaseRunning)
	sink.progress.notePhase(childPhaseRunning)
	sink.progress.notePhase(childPhaseTool)
	sink.progress.notePhase(childPhaseTool)

	var phases []string
	for _, e := range cap.progress() {
		if e.Tool.Name == event.SubagentProgressStatusName {
			phases = append(phases, e.Tool.Output)
		}
	}
	if len(phases) != 2 || phases[0] != childPhaseRunning || phases[1] != childPhaseTool {
		t.Fatalf("the parent heard the phases %v, want running then tool", phases)
	}
}

// A provider that is retrying is told to the parent: the parent would
// otherwise see nothing at all and read the wait as a hang.
func TestChildRetryIsVisibleToTheParent(t *testing.T) {
	cap := &progressCapture{}
	sink := childSink("sess-a", "call_parent", 0, cap, nil)

	sink.Emit(event.Event{Kind: event.Retrying})

	var saw bool
	for _, e := range cap.progress() {
		if e.Tool.Name == event.SubagentProgressStatusName && e.Tool.Output == childPhaseRetrying {
			saw = true
		}
	}
	if !saw {
		t.Fatal("the parent's card never showed that the child was retrying")
	}
}

// A child that ended says how it ended, and how long it took.
func TestChildEndIsToldWithItsDuration(t *testing.T) {
	cap := &progressCapture{}
	sink := childSink("sess-a", "call_parent", 0, cap, nil)

	sink.progress.finish(childPhaseCompleted, 1500*time.Millisecond)

	var last event.Event
	for _, e := range cap.progress() {
		last = e
	}
	if last.Tool.Name != event.SubagentProgressStatusName || last.Tool.Output != childPhaseCompleted {
		t.Fatalf("the parent heard %+v, want a completed status", last.Tool)
	}
	if last.Tool.DurationMs != 1500 {
		t.Fatalf("the parent heard a run of %dms, want 1500ms", last.Tool.DurationMs)
	}
}

// A delta is bounded: a long thought arrives in pieces, and the piece that
// was cut says so.
func TestChildDeltaIsBounded(t *testing.T) {
	cap := &progressCapture{}
	sink := childSink("sess-a", "call_parent", 0, cap, nil)

	long := strings.Repeat("x", childProgressMaxChars+500)
	sink.progress.noteDelta(event.SubagentProgressReasoningName, long)

	for _, e := range cap.progress() {
		if e.Tool.Name != event.SubagentProgressReasoningName {
			continue
		}
		if len(e.Tool.Output) > childProgressMaxChars {
			t.Fatalf("a delta of %d characters was sent, want at most %d", len(e.Tool.Output), childProgressMaxChars)
		}
		if !e.Tool.Bound.Lossy() {
			t.Fatal("a cut delta did not say it was cut")
		}
		return
	}
	t.Fatal("the long thought never reached the parent")
}

// One workspace fans a single event stream to every window, so a child's
// progress has to name the session whose call spawned it — otherwise no window
// can tell a child of its own from a neighbour's.
func TestChildProgressNamesTheSessionThatOwnsIt(t *testing.T) {
	cap := &progressCapture{}
	sink := childSink("sess-a", "call_parent", 0, cap, nil)

	sink.progress.notePhase(childPhaseRunning)
	sink.progress.noteDelta(event.SubagentProgressTextName, "the answer")
	sink.progress.finish(childPhaseCompleted, time.Second)

	got := cap.progress()
	if len(got) == 0 {
		t.Fatal("no progress reached the parent")
	}
	for _, e := range got {
		if e.Tool.SessionID != "sess-a" {
			t.Fatalf("progress carries session %q, want the session that owns the call", e.Tool.SessionID)
		}
	}
}
