package openai

import (
	"bufio"
	"context"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"sync/atomic"
	"time"

	"reasonix/internal/contract/provider"
)

// idleWatchdog closes the response body when the context is canceled (user
// interrupt) or the stream stalls past the client's timeout, so scanner.Scan()
// unblocks instead of hanging on a half-open connection.
//
// done lets the watchdog exit on a normal return; it owns the timer.
type idleWatchdog struct {
	stalled  atomic.Bool
	activity chan struct{}
	done     chan struct{}
}

// watchIdle starts the watchdog for a response body and answers the stall it
// observed. The caller closes done when the read is over.
func (c *client) watchIdle(ctx context.Context, resp *http.Response, idleTimeout time.Duration) *idleWatchdog {
	w := &idleWatchdog{
		activity: make(chan struct{}, 1),
		done:     make(chan struct{}),
	}
	go func() {
		idle := time.NewTimer(idleTimeout)
		defer idle.Stop()
		for {
			select {
			case <-ctx.Done():
				resp.Body.Close()
				return
			case <-idle.C:
				w.stalled.Store(true)
				resp.Body.Close()
				return
			case <-w.activity:
				if !idle.Stop() {
					select {
					case <-idle.C:
					default:
					}
				}
				idle.Reset(idleTimeout)
			case <-w.done:
				return
			}
		}
	}()
	return w
}

// ping tells the watchdog that the stream moved.
func (w *idleWatchdog) ping() {
	select { // non-blocking so a full buffer is fine
	case w.activity <- struct{}{}:
	default:
	}
}

// toolCallAccumulator gathers the tool calls a stream delivers by index. The
// arguments arrive in fragments, so a call is emitted once the stream ends.
type toolCallAccumulator struct {
	calls   map[int]*provider.ToolCall
	started map[int]bool
	// argBucket is the last progress tick sent for a call, so a large
	// argument payload reports itself without a tick per delta.
	argBucket map[int]int
	order     []int
}

func newToolCallAccumulator() *toolCallAccumulator {
	return &toolCallAccumulator{
		calls:     map[int]*provider.ToolCall{},
		started:   map[int]bool{},
		argBucket: map[int]int{},
	}
}

// add records one tool-call fragment and reports the chunks it produced.
func (a *toolCallAccumulator) add(tc chatToolCall) (start *provider.ToolCall, progress *provider.ToolCall, chars int) {
	cur, ok := a.calls[tc.Index]
	if !ok {
		cur = &provider.ToolCall{}
		a.calls[tc.Index] = cur
		a.order = append(a.order, tc.Index)
	}
	if tc.ID != "" {
		cur.ID = tc.ID
	}
	if tc.Function.Name != "" {
		cur.Name = tc.Function.Name
	}
	cur.Arguments += tc.Function.Arguments
	thoughtSignature := ""
	if tc.ExtraContent != nil {
		thoughtSignature = tc.ExtraContent.Google.ThoughtSignature
	}
	if thoughtSignature == "" {
		// Early Gemini OpenAI-compatible responses placed the field in
		// function. Accept that shape when replaying older sessions and
		// when talking to compatibility gateways that still emit it.
		thoughtSignature = tc.Function.ThoughtSignature
	}
	if thoughtSignature != "" {
		cur.ThoughtSignature = thoughtSignature
	}
	// Signal the call's start the moment its name is known, so a frontend
	// can show the tool card immediately rather than only after its
	// (possibly large) arguments finish streaming.
	if !a.started[tc.Index] && cur.Name != "" {
		a.started[tc.Index] = true
		start = &provider.ToolCall{ID: cur.ID, Name: cur.Name}
	}
	// Progress ticks while a large argument payload streams (a 30KB
	// write_file body can take a minute-plus): one chunk per 2KB bucket
	// so the consumer can show liveness without per-delta spam.
	if a.started[tc.Index] {
		if bucket := len(cur.Arguments) / 2048; bucket > a.argBucket[tc.Index] {
			a.argBucket[tc.Index] = bucket
			progress = &provider.ToolCall{ID: cur.ID, Name: cur.Name}
			chars = len(cur.Arguments)
		}
	}
	return start, progress, chars
}

// complete returns the calls in the order the stream first named them, with
// an id synthesized for the gateways that stream by index alone.
func (a *toolCallAccumulator) complete() []*provider.ToolCall {
	order := append([]int(nil), a.order...)
	sort.Slice(order, func(i, j int) bool { return order[i] < order[j] })
	out := make([]*provider.ToolCall, 0, len(order))
	for _, idx := range order {
		tc := a.calls[idx]
		if tc.ID == "" {
			// Some OpenAI-compatible gateways stream tool calls by index with no id.
			// Synthesize a stable one so the result can be paired back to its call —
			// an empty tool_call_id collapses multi-tool turns downstream.
			tc.ID = fmt.Sprintf("call_%d", idx)
		}
		out = append(out, tc)
	}
	return out
}

// scanLines reads the SSE body line by line, skipping the ones that carry no
// event.
func scanLines(resp *http.Response) *bufio.Scanner {
	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	return scanner
}

// sseData returns the payload of an SSE line, or "" when the line carries no
// event of its own.
func sseData(line string) string {
	line = strings.TrimSpace(line)
	if line == "" || !strings.HasPrefix(line, "data:") {
		return ""
	}
	return strings.TrimSpace(strings.TrimPrefix(line, "data:"))
}
