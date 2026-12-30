package serve

import (
	"context"
	"log/slog"
	"sync"
	"time"
)

// Permission and extra-folder edits must reach the active controller without a
// restart. A rebuild is refused while a turn is running, so a busy edit is
// remembered here and applied as soon as the turn settles.
type rebuildState struct {
	mu      sync.Mutex
	waiting bool
	started sync.Once
}

func (s *Server) pending() bool {
	if s.pendingRebuild == nil {
		return false
	}
	s.pendingRebuild.mu.Lock()
	defer s.pendingRebuild.mu.Unlock()
	return s.pendingRebuild.waiting
}
func (s *Server) setPending(on bool) {
	if s.pendingRebuild == nil {
		return
	}
	s.pendingRebuild.mu.Lock()
	s.pendingRebuild.waiting = on
	s.pendingRebuild.mu.Unlock()
}

func (s *Server) markPendingRebuild() {
	if s.pendingRebuild == nil {
		s.pendingRebuild = &rebuildState{}
	}
	s.setPending(true)
	s.pendingRebuild.started.Do(func() { go s.watchPendingRebuild() })
}

func (s *Server) watchPendingRebuild() {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for range ticker.C {
		if !s.pending() || controllerHasActiveRuntimeWork(s.ctl()) {
			continue
		}
		s.setPending(false)
		if err := s.rebuildInPlace(context.Background()); err != nil {
			s.setPending(true)
			slog.Warn("serve: deferred permission rebuild failed", "err", err)
			continue
		}
		s.rebuildSiblings(context.Background())
	}
}
