package agent

import (
	"testing"
	"time"

	"reasonix/internal/contract/tool"
)

// Guidance that arrives while a turn is held releases whatever the turn is
// waiting on, so the guidance can reach the model at the next boundary. A
// turn held by a long wait was the one place it otherwise never would.
func TestGuidanceReleasesAToolWaitingOnTheTurn(t *testing.T) {
	var inbox steerInbox
	inbox.open()
	// A waiter takes the current generation before it starts waiting.
	waiting := inbox.wakeSignal().Current()
	if !inbox.admit(steerEntry{text: "look at this instead"}) {
		t.Fatal("setup: guidance was refused while the turn was running")
	}
	select {
	case <-waiting:
	case <-time.After(time.Second):
		t.Fatal("guidance did not release the waiting tool")
	}
	// The next wait waits for the next guidance rather than returning at once.
	next := inbox.wakeSignal().Current()
	select {
	case <-next:
		t.Fatal("the next wait was released before any new guidance arrived")
	case <-time.After(50 * time.Millisecond):
	}
}

// Guidance that arrives after the turn ended is refused, and so it never
// releases anything.
func TestGuidanceAfterTheTurnIsRefused(t *testing.T) {
	var inbox steerInbox
	inbox.open()
	inbox.close()
	if inbox.admit(steerEntry{text: "too late"}) {
		t.Fatal("guidance was accepted after the turn closed")
	}
}

// The wake signal is the one the turn carries, so a tool call inherits the
// same generation the turn is watching.
func TestTheTurnAndItsToolsShareOneWakeSignal(t *testing.T) {
	var inbox steerInbox
	inbox.open()
	wake := inbox.wakeSignal()
	ctx := tool.WithSteerWake(t.Context(), wake)
	if tool.SteerWakeFrom(ctx) != wake {
		t.Fatal("the tool call did not inherit the turn's wake signal")
	}
}
