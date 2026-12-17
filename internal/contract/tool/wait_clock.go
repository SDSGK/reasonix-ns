package tool

import (
	"context"
	"sync"
	"time"
)

// WaitClock accumulates the stretches a turn spent parked on a person (ask,
// approval, plan decision) or a background job. It rides on the turn's context
// so both the controller and tools can enter and leave a wait, and the agent
// reads the sum at close. Overlapping waits count once.
type WaitClock struct {
	mu    sync.Mutex
	depth int
	since time.Time
	total time.Duration
}

type waitClockKey struct{}

// WithWaitClock binds a fresh clock to the turn's context, returning the ctx
// to pass down and the clock the turn will read at its close.
func WithWaitClock(ctx context.Context) (context.Context, *WaitClock) {
	c := &WaitClock{}
	return context.WithValue(ctx, waitClockKey{}, c), c
}

// WaitClockOrCreate reuses a clock the host already bound to this turn, or
// opens one when the turn was started elsewhere. The host binds it so it can
// read the total when it closes the turn; the agent just adds to it.
func WaitClockOrCreate(ctx context.Context) (context.Context, *WaitClock) {
	if c := WaitClockFrom(ctx); c != nil {
		return ctx, c
	}
	return WithWaitClock(ctx)
}

// WaitClockFrom reads the clock a turn carries, or nil when there is none
// (a headless call). Callers treat nil as a no-op.
func WaitClockFrom(ctx context.Context) *WaitClock {
	c, _ := ctx.Value(waitClockKey{}).(*WaitClock)
	return c
}

// Begin marks the start of a wait. It is safe to call with no clock.
func (c *WaitClock) Begin() {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.depth == 0 {
		c.since = time.Now()
	}
	c.depth++
}

// End closes a wait, adding its span to the total. It is safe with no clock.
func (c *WaitClock) End() {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.depth == 0 {
		return
	}
	c.depth--
	if c.depth == 0 {
		c.total += time.Since(c.since)
	}
}

// WaitedMs is the accumulated wait time, in whole milliseconds.
func (c *WaitClock) WaitedMs() int64 {
	if c == nil {
		return 0
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.total.Milliseconds()
}
