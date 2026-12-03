package control

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"reasonix/internal/contract/config"
	"reasonix/internal/contract/event"
)

// A side conversation is a question asked beside the session: read-only, kept
// only in memory, and gone when closed. It never touches the main transcript or
// its history; what it costs is billed to this session under its own source.

const (
	maxSideQuoteRunes = 20000
	maxSideQuotes     = 8
)

var (
	// ErrSideUnavailable: this build assembled no side conversation runner.
	ErrSideUnavailable = errors.New("side conversations are not available in this session")
	// ErrSideUnknown is a side conversation id nobody holds (closed, or never opened).
	ErrSideUnknown = errors.New("no such side conversation")
	// ErrSideReleased is a side conversation the kernel released after it sat
	// without a question for the idle window: its context is gone, so the
	// person starts a new one rather than continuing a dead thread.
	ErrSideReleased = errors.New("that side conversation was released after sitting idle")
	// ErrSideBusy: one question at a time per side conversation.
	ErrSideBusy = errors.New("this side conversation is still answering")
	// ErrSideLimit: the user's max_side_sessions is reached.
	ErrSideLimit = errors.New("too many side conversations are open")
	// ErrSideEmpty is a question with nothing in it.
	ErrSideEmpty = errors.New("a side conversation needs a question")
)

// SideConversation is one side conversation as the assembly builds it. Ask
// answers one question and remembers it; the controller routes its events.
type SideConversation interface {
	Ask(ctx context.Context, prompt string, sink event.Sink) (string, error)
}

// SideFactory opens a new, empty side conversation.
type SideFactory func() (SideConversation, error)

type sideEntry struct {
	conv SideConversation
	// asking is held for the duration of one question: a second is refused.
	asking sync.Mutex
	// cancelMu guards running, which stop reaches while a question holds asking.
	cancelMu sync.Mutex
	running  context.CancelFunc
	closed   bool
	// idle is how long this conversation may sit without a question before it
	// is released; zero means it is held until it is closed.
	idle time.Duration
	// lastUsed is when it last did something. The release timer reads it, so
	// a question that arrives in time keeps the conversation alive.
	lastUsed time.Time
	// timer is the pending release; stopped when the conversation is closed.
	timer *time.Timer
}

// sideSet owns the open side conversations, behind its own lock so a question
// that takes a minute never stalls an approval or a status poll.
type sideSet struct {
	mu      sync.Mutex
	factory SideFactory
	open    map[string]*sideEntry
	seq     int
	closed  bool
	// released remembers the conversations the idle window released, so a
	// question that arrives afterwards is told its context is gone rather
	// than that no such conversation exists.
	released map[string]bool
}

// releasedSideMemory is how many released conversations are remembered. It
// only has to outlive the question that arrives right after a release.
const releasedSideMemory = 64

func (s *sideSet) openOne(limit int, idle time.Duration) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.factory == nil {
		return "", ErrSideUnavailable
	}
	if s.closed {
		return "", ErrSideUnavailable
	}
	if limit > 0 && len(s.open) >= limit {
		return "", ErrSideLimit
	}
	conv, err := s.factory()
	if err != nil {
		return "", err
	}
	s.seq++
	id := fmt.Sprintf("side-%d", s.seq)
	if s.open == nil {
		s.open = map[string]*sideEntry{}
	}
	entry := &sideEntry{conv: conv, idle: idle, lastUsed: time.Now()}
	s.open[id] = entry
	s.armLocked(id, entry, idle)
	return id, nil
}

func (s *sideSet) get(id string) (*sideEntry, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, ok := s.open[id]
	return e, ok
}

// wasReleased says whether this id was one the idle window released.
func (s *sideSet) wasReleased(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.released[id]
}

// armLocked schedules the release of a conversation that is not asked
// anything. The timer fires once and the conversation is gone: a question that
// arrives in the meantime moves the deadline rather than the release. The
// caller holds the lock.
func (s *sideSet) armLocked(id string, e *sideEntry, wait time.Duration) {
	if wait <= 0 {
		return
	}
	if cur, ok := s.open[id]; !ok || cur != e {
		return
	}
	if e.timer != nil {
		e.timer.Stop()
	}
	e.timer = time.AfterFunc(wait, func() { s.reap(id, e) })
}

// touch records that the conversation did something, and moves its release
// deadline out by the idle window.
func (s *sideSet) touch(id string, e *sideEntry) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e.lastUsed = time.Now()
	s.armLocked(id, e, e.idle)
}

// reap releases a conversation that has sat without a question for the idle
// window, so a panel nobody came back to stops holding a slot.
func (s *sideSet) reap(id string, e *sideEntry) {
	s.mu.Lock()
	cur, ok := s.open[id]
	if !ok || cur != e {
		s.mu.Unlock()
		return
	}
	if left := e.idle - time.Since(e.lastUsed); left > 0 {
		// It was used again after the timer was set: wait out the rest of the
		// window instead of releasing it now.
		s.armLocked(id, e, left)
		s.mu.Unlock()
		return
	}
	if e.busy() {
		// A question is still running, so the conversation is not idle: it is
		// answering, not sitting there. The window restarts once it is done.
		s.armLocked(id, e, e.idle)
		s.mu.Unlock()
		return
	}
	delete(s.open, id)
	s.rememberReleased(id)
	s.mu.Unlock()
	e.stop()
}

// rememberReleased notes that this id was released, so a later question is
// answered with the reason rather than with a bare "no such conversation".
func (s *sideSet) rememberReleased(id string) {
	if s.released == nil {
		s.released = map[string]bool{}
	}
	if len(s.released) >= releasedSideMemory {
		for k := range s.released {
			delete(s.released, k)
			break
		}
	}
	s.released[id] = true
}

// close drops one side conversation and stops any question it is answering.
func (s *sideSet) close(id string) {
	s.mu.Lock()
	e, ok := s.open[id]
	delete(s.open, id)
	if ok && e.timer != nil {
		e.timer.Stop()
	}
	s.mu.Unlock()
	if ok {
		e.stop()
	}
}

func (s *sideSet) closeAll() {
	s.mu.Lock()
	s.closed = true
	all := s.open
	s.open = nil
	for _, e := range all {
		if e.timer != nil {
			e.timer.Stop()
		}
	}
	s.mu.Unlock()
	for _, e := range all {
		e.stop()
	}
}

func (e *sideEntry) stop() {
	e.cancelMu.Lock()
	e.closed = true
	cancel := e.running
	e.cancelMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

func (e *sideEntry) setRunning(cancel context.CancelFunc) {
	e.cancelMu.Lock()
	e.running = cancel
	closed := e.closed
	e.cancelMu.Unlock()
	// A question that begins after the side was closed never gets to run.
	if closed && cancel != nil {
		cancel()
	}
}

// busy says whether a question is running right now. A conversation that is
// answering is not sitting idle, so the release window does not apply to it.
func (e *sideEntry) busy() bool {
	e.cancelMu.Lock()
	defer e.cancelMu.Unlock()
	return e.running != nil
}

// OpenSide starts an empty side conversation and returns its id. It is
// released on its own once it has sat without a question for the idle
// window, so a panel nobody came back to stops holding a slot.
func (c *Controller) OpenSide() (string, error) {
	cfg := config.LoadForEdit(config.UserConfigPath())
	return c.side.openOne(cfg.SideSessionLimit(), cfg.SideSessionIdle())
}

// CloseSide discards a side conversation: its history, and any question still running.
func (c *Controller) CloseSide(id string) { c.side.close(id) }

// AskSide puts a question to a side conversation. quotes are passages the
// person selected in the main conversation; they ride this one question as
// quoted text and are not added to the main session.
// Progress is request-scoped; only usage is sent to the main session sink.
func (c *Controller) AskSide(ctx context.Context, id, question string, quotes []string, progress event.Sink) (string, error) {
	question = strings.TrimSpace(question)
	if question == "" {
		return "", ErrSideEmpty
	}
	entry, ok := c.side.get(id)
	if !ok {
		// A conversation the idle window released is not the same as one that
		// never existed: its context is gone, and the person has to start a
		// new one rather than continue a thread that was cleared.
		if c.side.wasReleased(id) {
			return "", ErrSideReleased
		}
		return "", ErrSideUnknown
	}
	if !entry.asking.TryLock() {
		return "", ErrSideBusy
	}
	defer entry.asking.Unlock()
	// The question keeps the conversation alive: the idle window counts from
	// the last thing it did.
	c.side.touch(id, entry)
	ctx, cancel := context.WithCancel(ctx)
	entry.setRunning(cancel)
	defer func() {
		cancel()
		entry.setRunning(nil)
		// The answer is the last thing the conversation did, so the window
		// runs from when it ended rather than from when it began.
		c.side.touch(id, entry)
	}()
	return entry.conv.Ask(ctx, sidePrompt(question, quotes), event.FuncSink(func(e event.Event) {
		if e.Kind == event.Usage {
			e.UsageSource = event.UsageSourceSide
			if c.sink != nil {
				c.sink.Emit(e)
			}
		} else if progress != nil {
			progress.Emit(e)
		}
	}))
}

// sidePrompt is the one message a question becomes: the quoted passages, fenced
// and capped, then the question.
func sidePrompt(question string, quotes []string) string {
	var b strings.Builder
	n := 0
	for _, q := range quotes {
		q = strings.TrimSpace(q)
		if q == "" || n >= maxSideQuotes {
			continue
		}
		n++
		if r := []rune(q); len(r) > maxSideQuoteRunes {
			q = string(r[:maxSideQuoteRunes]) + "\n[…cut]"
		}
		fmt.Fprintf(&b, "Quoted from the main conversation (passage %d):\n<<<\n%s\n>>>\n\n", n, q)
	}
	b.WriteString(question)
	return b.String()
}
