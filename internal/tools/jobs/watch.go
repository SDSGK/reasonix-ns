package jobs

import (
	"context"
	"regexp"
	"sync"
	"time"
)

// watchCarry is how much of the previous write each pattern keeps. A match
// split across two writes is still seen, and a stream that never sends a
// newline cannot grow this without end.
const watchCarry = 4 << 10

// WaitOptions is what one wait is willing to be woken by. The zero value waits
// for the jobs to finish and nothing else.
type WaitOptions struct {
	// Timeout returns what is known so far instead of blocking further.
	Timeout time.Duration
	// Match returns as soon as a job writes something it matches. The caller
	// supplies it: only the caller knows what it waits for, and a host picking
	// which words deserve an interruption is the guess this avoids.
	Match *regexp.Regexp
	// Echo receives what the jobs write while the wait lasts, as whole lines,
	// starting from their latest output. Never called under a job's lock.
	Echo func(string)
	// Interrupt releases the wait early without touching the work it watches:
	// the caller stops waiting and the job keeps running.
	Interrupt <-chan struct{}
	// OnBlock fires once when the wait will actually park on a job that is
	// still running; OnUnblock fires once when it returns. A wait over jobs
	// that are already done fires neither. A host uses the pair to show a
	// "waiting on background work" phase for exactly the block's lifetime.
	OnBlock   func()
	OnUnblock func()
}

// WaitOutcome says why a wait ended. A job still running means one thing after
// a match and another after a timeout, and the caller cannot tell from status.
type WaitOutcome string

const (
	WaitFinished  WaitOutcome = "finished"
	WaitMatched   WaitOutcome = "matched"
	WaitTimedOut  WaitOutcome = "timeout"
	WaitCancelled WaitOutcome = "cancelled"
	// WaitInterrupted means the caller stopped waiting on purpose — guidance
	// arrived — while the work it watched kept running.
	WaitInterrupted WaitOutcome = "interrupted"
)

// outputWatch wakes one wait when a job writes something its pattern matches.
type outputWatch struct {
	echo  func([]byte)
	re    *regexp.Regexp
	hit   chan struct{}
	fired bool
	carry []byte
}

// notifyWatches is called under the job's lock for every write.
func (j *Job) notifyWatches(p []byte) {
	for _, w := range j.watches {
		if w.echo != nil {
			w.echo(p)
			continue
		}
		if w.fired {
			continue
		}
		window := append(w.carry, p...)
		if w.re.Match(window) {
			w.fired = true
			close(w.hit)
			continue
		}
		w.carry = lastBytes(window, watchCarry)
	}
}

func (j *Job) watch(re *regexp.Regexp) *outputWatch {
	w := &outputWatch{re: re, hit: make(chan struct{})}
	j.mu.Lock()
	defer j.mu.Unlock()
	// What already arrived counts, or a caller that asked a moment too late
	// waits out its whole timeout for something already true. The retained
	// tail is the window such a caller can expect an answer from.
	if re.Match(j.tail) {
		w.fired = true
		close(w.hit)
		return w
	}
	// Seeded from what is already there. A watch registered mid-line would
	// otherwise never match a pattern the next write only completes — the
	// half it needed arrived before it was watching.
	w.carry = lastBytes(j.tail, watchCarry)
	j.watches = append(j.watches, w)
	return w
}

// lastBytes copies at most n trailing bytes, so a carry cannot alias a buffer
// that keeps being written to.
func lastBytes(b []byte, n int) []byte {
	if len(b) > n {
		b = b[len(b)-n:]
	}
	return append([]byte(nil), b...)
}

func (j *Job) unwatch(target *outputWatch) {
	j.mu.Lock()
	defer j.mu.Unlock()
	for i, w := range j.watches {
		if w == target {
			j.watches = append(j.watches[:i], j.watches[i+1:]...)
			return
		}
	}
}

func (j *Job) producedBytes() int64 {
	j.mu.Lock()
	defer j.mu.Unlock()
	return j.written
}

// reportedSteps is how many steps the runner had reported when it was asked.
// A caller compares two readings to see whether a job advanced without writing.
func (j *Job) reportedSteps() int64 {
	j.mu.Lock()
	defer j.mu.Unlock()
	return j.times.steps
}

// WaitForSession blocks until the jobs finish, one of them writes something
// opts.Match matches, the timeout expires, or ctx ends. Each result carries
// what the job produced while this call was waiting, which is the only reading
// that tells a task making slow progress from one that has stopped.
func (m *Manager) WaitForSession(ctx context.Context, parentSession string, ids []string, opts WaitOptions) ([]Result, WaitOutcome) {
	targets := m.resolve(parentSession, ids)
	if len(targets) == 0 {
		return nil, WaitFinished
	}
	// Announce a real block only when at least one target is still running.
	// A wait over finished jobs returns from the loop without parking, so it
	// must not flip the host's phase. Check once up front: the pair brackets
	// the call, and a job finishing between here and the loop only makes the
	// phase shorter, never wrong.
	if anyRunning(targets) {
		if opts.OnBlock != nil {
			opts.OnBlock()
		}
		if opts.OnUnblock != nil {
			defer opts.OnUnblock()
		}
	}
	before := make(map[string]int64, len(targets))
	beforeSteps := make(map[string]int64, len(targets))
	for _, j := range targets {
		before[j.ID] = j.producedBytes()
		beforeSteps[j.ID] = j.reportedSteps()
	}
	finish := func(outcome WaitOutcome) ([]Result, WaitOutcome) {
		out := m.results(targets)
		for i := range out {
			if out[i].Progress != nil {
				out[i].Progress.Delta = maxInt64(0, out[i].Progress.Produced-before[out[i].ID])
				out[i].Progress.StepDelta = maxInt64(0, out[i].Progress.Steps-beforeSteps[out[i].ID])
			}
		}
		return out, outcome
	}

	if opts.Echo != nil {
		defer pumpEcho(newEcho(opts.Echo, len(targets) > 1), targets)()
	}

	var timeout <-chan time.Time
	if opts.Timeout > 0 {
		t := time.NewTimer(opts.Timeout)
		defer t.Stop()
		timeout = t.C
	}

	var matched <-chan struct{}
	if opts.Match != nil {
		// One channel for all of them: the first job to match ends the wait,
		// which is what asking to be told when something happens means.
		merged, done := make(chan struct{}), make(chan struct{})
		defer close(done)
		var once sync.Once
		for _, j := range targets {
			w := j.watch(opts.Match)
			defer j.unwatch(w)
			go func(w *outputWatch) {
				select {
				case <-w.hit:
					once.Do(func() { close(merged) })
				case <-done:
				}
			}(w)
		}
		matched = merged
	}

	for _, j := range targets {
		select {
		case <-j.done:
		case <-ctx.Done():
			return finish(WaitCancelled)
		case <-timeout:
			return finish(WaitTimedOut)
		case <-matched:
			return finish(WaitMatched)
		case <-opts.Interrupt:
			// The caller stopped waiting; the job keeps running and the
			// caller asks for its output again when it wants it.
			return finish(WaitInterrupted)
		}
	}
	return finish(WaitFinished)
}

func maxInt64(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}

// anyRunning reports whether at least one target's done channel is still
// open, which is what decides whether a wait will actually park. A closed
// done means the job's goroutine has ended and its result is already there.
func anyRunning(targets []*Job) bool {
	for _, j := range targets {
		select {
		case <-j.done:
		default:
			return true
		}
	}
	return false
}
