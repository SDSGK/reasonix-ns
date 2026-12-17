package tool

import (
	"context"
	"testing"
	"time"
)

func TestWaitClockAccumulatesOnlyOpenStretches(t *testing.T) {
	_, c := WithWaitClock(context.Background())
	if got := c.WaitedMs(); got != 0 {
		t.Fatalf("fresh clock = %d, want 0", got)
	}
	// An unmatched End is harmless.
	c.End()
	if got := c.WaitedMs(); got != 0 {
		t.Fatalf("unmatched End produced %d", got)
	}
	c.Begin()
	time.Sleep(12 * time.Millisecond)
	c.End()
	if got := c.WaitedMs(); got < 10 {
		t.Fatalf("one wait = %dms, want >= 10", got)
	}
	first := c.WaitedMs()

	// Two more waits add on; time after the last End is not counted.
	c.Begin()
	time.Sleep(8 * time.Millisecond)
	c.End()
	c.Begin()
	time.Sleep(8 * time.Millisecond)
	c.End()
	if got := c.WaitedMs(); got <= first {
		t.Fatalf("two more waits did not add: %d <= %d", got, first)
	}
	settled := c.WaitedMs()
	time.Sleep(15 * time.Millisecond)
	if got := c.WaitedMs(); got != settled {
		t.Fatalf("idle time counted: %d != %d", got, settled)
	}
}

func TestWaitClockNestedIsOneWait(t *testing.T) {
	_, c := WithWaitClock(context.Background())
	c.Begin()
	c.Begin() // nested (e.g. plan approval inside an ask) is still one wait
	time.Sleep(12 * time.Millisecond)
	c.End()
	if got := c.WaitedMs(); got != 0 {
		t.Fatalf("nested wait closed too early: %d", got)
	}
	c.End()
	if got := c.WaitedMs(); got < 10 {
		t.Fatalf("nested wait total = %d, want >= 10", got)
	}
}

func TestWaitClockOrCreateReusesTheHostClock(t *testing.T) {
	ctx, host := WithWaitClock(context.Background())
	_, agent := WaitClockOrCreate(ctx)
	if agent != host {
		t.Fatal("the agent did not reuse the host's clock")
	}
	_, fresh := WaitClockOrCreate(context.Background())
	if fresh == nil {
		t.Fatal("a headless turn must still get a clock")
	}
}
