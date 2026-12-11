package delegation

import (
	"sync"

	"reasonix/internal/runtime/agent"
)

// steerSlot is one run's handle to its live child. The slot exists from Begin
// (when the ref is known) to Release (when the run ends). The Steerer itself
// is installed when the child is built, through agent.Options.OnStart; before
// that the slot holds nothing and steer() reports no delivery. Keeping the
// slot separate from the Steerer makes "the run exists" and "the child is
// running" two states the registry can tell apart, and gives Release a stable
// identity to unbind even if the same ref is opened again immediately after.
type steerSlot struct {
	mu      sync.RWMutex
	steerer agent.Steerer
}

func (s *steerSlot) set(st agent.Steerer) {
	s.mu.Lock()
	s.steerer = st
	s.mu.Unlock()
}

func (s *steerSlot) steer(text string) bool {
	s.mu.RLock()
	st := s.steerer
	s.mu.RUnlock()
	if st == nil {
		return false
	}
	return st.Steer(text)
}

// steererRegistry maps a run ref to the live child that can take guidance.
// It is keyed by ref so two children never share a delivery, and a stale
// unbind can never remove a newer run's slot for the same ref.
type steererRegistry struct {
	mu   sync.RWMutex
	live map[string]*steerSlot
}

func newSteererRegistry() *steererRegistry {
	return &steererRegistry{live: make(map[string]*steerSlot)}
}

// bind opens a slot for ref before the child is built. It replaces any slot
// left behind by a run that ended without releasing, which cannot take a
// steer. Callers unbind the exact slot they bound when the run ends.
func (r *steererRegistry) bind(ref string) *steerSlot {
	slot := &steerSlot{}
	r.mu.Lock()
	if r.live == nil {
		r.live = make(map[string]*steerSlot)
	}
	r.live[ref] = slot
	r.mu.Unlock()
	return slot
}

// unbind removes slot only if it is still the one bound to ref: a run that is
// finishing must not clear a later run that already took the same ref.
func (r *steererRegistry) unbind(ref string, slot *steerSlot) {
	r.mu.Lock()
	if r.live[ref] == slot {
		delete(r.live, ref)
	}
	r.mu.Unlock()
}

// steer hands text to the live child named ref at its next tool boundary. It
// reports whether anything took it — false means the caller must open a new
// round instead, because no child is running under that ref right now.
func (r *steererRegistry) steer(ref, text string) bool {
	r.mu.RLock()
	slot := r.live[ref]
	r.mu.RUnlock()
	if slot == nil {
		return false
	}
	return slot.steer(text)
}
