package tool

import (
	"context"
	"sync"
)

// SteerWake releases whatever is blocked on the turn's progress when
// guidance arrives mid-turn. A waiter takes the current channel and
// selects on it; the holder closes it to release the wait and replaces
// it, so the next wait waits for the next piece of guidance instead of
// returning at once.
type SteerWake struct {
	mu sync.Mutex
	ch chan struct{}
}

// NewSteerWake returns a wake signal with one generation ready.
func NewSteerWake() *SteerWake { return &SteerWake{ch: make(chan struct{})} }

// Current returns the channel a waiter selects on. A nil receiver yields a
// nil channel, which blocks forever — the shape a select needs when there is
// nothing to wait for.
func (w *SteerWake) Current() <-chan struct{} {
	if w == nil {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.ch == nil {
		w.ch = make(chan struct{})
	}
	return w.ch
}

// Broadcast releases every waiter on the current generation and starts a new
// one. A waiter that took the previous channel is already awake; one that
// takes the new one waits for the next guidance.
func (w *SteerWake) Broadcast() {
	if w == nil {
		return
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.ch == nil {
		w.ch = make(chan struct{})
		return
	}
	close(w.ch)
	w.ch = make(chan struct{})
}

type steerWakeContextKey struct{}

// WithSteerWake carries the turn's wake signal on the context every tool call
// inherits.
func WithSteerWake(ctx context.Context, w *SteerWake) context.Context {
	if ctx == nil || w == nil {
		return ctx
	}
	return context.WithValue(ctx, steerWakeContextKey{}, w)
}

// SteerWakeFrom returns the wake signal a turn carries, or nil when the call
// is not part of one.
func SteerWakeFrom(ctx context.Context) *SteerWake {
	if ctx == nil {
		return nil
	}
	w, _ := ctx.Value(steerWakeContextKey{}).(*SteerWake)
	return w
}
