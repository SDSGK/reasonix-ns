package delegation

import (
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"reasonix/internal/state/sessionstore"
)

// transcriptFlushInterval is how often a running sub-agent's transcript is
// written to disk while it works. It bounds how much of a run's work a killed
// process takes with it.
var transcriptFlushInterval atomic.Int64

func init() { transcriptFlushInterval.Store(int64(10 * time.Second)) }

// transcriptFlusher writes one running sub-agent's transcript to disk while
// the run works, so a killed process leaves the work it had done readable.
type transcriptFlusher struct {
	// mu guards the written bookkeeping below, which the periodic writer and
	// a forced flush both touch.
	mu sync.Mutex
	// sess is the run's conversation, shared with the agent that appends to
	// it; the session's own lock guards the copy the write takes.
	sess *sessionstore.Session
	// ref names the run whose transcript this is.
	ref string
	// parent owns the run, so a destroyed parent stops the writes instead of
	// recreating the artifacts it deleted.
	parent string
	// created is when the run began; the transcript's branch metadata is
	// seeded with it, so the record says when the run started and not when
	// its first flush landed.
	created time.Time
	// written says the transcript has reached the disk, so the branch
	// metadata is seeded once rather than on every write.
	written bool
	// version is the conversation version the last write covered, so a run
	// that has not moved since then is not written again.
	version uint64
	stop    chan struct{}
	done    chan struct{}
	once    sync.Once
}

// stopAndWait ends the periodic write and waits for the write in flight, so
// the terminal write is the last one this run makes.
func (f *transcriptFlusher) stopAndWait() {
	f.once.Do(func() { close(f.stop) })
	<-f.done
}

// startFlush begins the periodic transcript write of a running sub-agent.
func (s *SubagentStore) startFlush(run *SubagentRun) {
	if s == nil || run == nil || run.Ref == "" || run.Session == nil {
		return
	}
	s.stopFlush(run.Ref)
	f := &transcriptFlusher{
		sess:    run.Session,
		ref:     run.Ref,
		parent:  run.Meta.ParentSession,
		created: run.Meta.CreatedAt,
		stop:    make(chan struct{}),
		done:    make(chan struct{}),
	}
	s.mu.Lock()
	s.flushers[run.Ref] = f
	s.mu.Unlock()
	go s.flushLoop(f)
}

// stopFlush ends the periodic write of a run and waits for it, so the run's
// terminal write lands after every partial one.
func (s *SubagentStore) stopFlush(ref string) {
	if s == nil || ref == "" {
		return
	}
	s.mu.Lock()
	f := s.flushers[ref]
	delete(s.flushers, ref)
	s.mu.Unlock()
	if f == nil {
		return
	}
	f.stopAndWait()
}

// flushLoop writes the run's transcript on a timer until the run ends.
func (s *SubagentStore) flushLoop(f *transcriptFlusher) {
	defer close(f.done)
	ticker := time.NewTicker(time.Duration(transcriptFlushInterval.Load()))
	defer ticker.Stop()
	for {
		select {
		case <-f.stop:
			return
		case <-ticker.C:
			if err := s.flushTranscript(f); err != nil {
				slog.Warn("delegation: sub-agent transcript could not be written while the run works", "ref", f.ref, "err", err)
			}
		}
	}
}

// flushNow writes one run's transcript now, as the periodic writer does.
func (s *SubagentStore) flushNow(ref string) error {
	if s == nil || ref == "" {
		return nil
	}
	s.mu.Lock()
	f := s.flushers[ref]
	s.mu.Unlock()
	if f == nil {
		return nil
	}
	return s.flushTranscript(f)
}

// flushTranscript writes the run's current transcript to disk. A failed write
// is the caller's to log: the transcript on disk is a convenience, not the
// run's result.
func (s *SubagentStore) flushTranscript(f *transcriptFlusher) error {
	if s == nil || f == nil || f.sess == nil {
		return nil
	}
	if s.destroyed != nil && s.destroyed(f.parent) {
		return nil
	}
	if !f.sess.HasContent() {
		// A run that has only its system prompt has nothing to persist yet.
		return nil
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	version := f.sess.TranscriptVersion()
	if f.written && version == f.version {
		return nil
	}
	path := s.sessionPath(f.ref)
	if !f.written {
		if err := s.ensureBranchCreatedAt(path, f.created); err != nil {
			return err
		}
	}
	if err := f.sess.Save(path); err != nil {
		return err
	}
	f.written = true
	f.version = version
	return nil
}
