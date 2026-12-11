package tool

import (
	"context"
	"sync"
)

// BlockingWaitSink records whether the tool call running under a context
// genuinely held the turn waiting on background work. The wait tool marks it
// when it actually waited on at least one job; the agent reads it when it
// files that call's receipt, so a blocking wait can be told apart from a
// non-blocking read such as bash_output. A sink lives for exactly one call.
type BlockingWaitSink struct {
	mu     sync.Mutex
	waited bool
}

type blockingWaitSinkKey struct{}

// WithBlockingWaitSink opens a sink for the call running under ctx.
func WithBlockingWaitSink(ctx context.Context) (context.Context, *BlockingWaitSink) {
	s := &BlockingWaitSink{}
	return context.WithValue(ctx, blockingWaitSinkKey{}, s), s
}

// NoteBlockingWait marks that this call genuinely held the turn waiting on
// background work. It is a no-op without a sink, so a wait issued from a
// headless context stays harmless.
func NoteBlockingWait(ctx context.Context) {
	s, _ := ctx.Value(blockingWaitSinkKey{}).(*BlockingWaitSink)
	if s == nil {
		return
	}
	s.mu.Lock()
	s.waited = true
	s.mu.Unlock()
}

// Waited reports whether the call marked a genuine blocking wait.
func (s *BlockingWaitSink) Waited() bool {
	if s == nil {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.waited
}
