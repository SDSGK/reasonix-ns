package console

import (
	"errors"
	"testing"
)

// A graceful stop failure must escalate to the forced pass. This is the exact
// Windows case: taskkill /T refuses while a child (node/vite) is alive, and
// old code returned that error immediately so recall never killed anything.
func TestProcStopSequenceEscalatesOnGracefulFailure(t *testing.T) {
	gracefulErr := errors.New("only forcefully terminate with /F")
	var calls []bool
	kill := func(force bool) error {
		calls = append(calls, force)
		if !force {
			return gracefulErr // non-forced taskkill fails on a live child chain
		}
		return nil // forced kill succeeds
	}
	drained := func() bool { t.Fatal("drained must not be consulted after a graceful failure"); return false }
	gone := func() bool { return true }
	if err := procStopSequence(kill, gone, drained); err != nil {
		t.Fatalf("stop returned %v, want nil after forced success", err)
	}
	if len(calls) != 2 || calls[0] || !calls[1] {
		t.Fatalf("kill calls = %v, want [graceful, forced]", calls)
	}
}

// A graceful success that drained the group ends the sequence without a forced
// pass — the common Unix case, so we don't send KILL to an already-dead group.
func TestProcStopSequenceGracefulDrained(t *testing.T) {
	var calls []bool
	kill := func(force bool) error { calls = append(calls, force); return nil }
	if err := procStopSequence(kill, func() bool { return false }, func() bool { return true }); err != nil {
		t.Fatal(err)
	}
	if len(calls) != 1 || calls[0] {
		t.Fatalf("kill calls = %v, want [graceful] only", calls)
	}
}

// A graceful success that did NOT drain (Windows, or a stubborn child) must
// still escalate to the forced pass.
func TestProcStopSequenceGracefulNotDrainedEscalates(t *testing.T) {
	var calls []bool
	kill := func(force bool) error { calls = append(calls, force); return nil }
	if err := procStopSequence(kill, func() bool { return true }, func() bool { return false }); err != nil {
		t.Fatal(err)
	}
	if len(calls) != 2 || calls[0] || !calls[1] {
		t.Fatalf("kill calls = %v, want [graceful, forced]", calls)
	}
}

// A forced pass that errors because the process is already gone is a success.
func TestProcStopSequenceForcedRace(t *testing.T) {
	kill := func(force bool) error {
		if !force {
			return errors.New("graceful failed")
		}
		return errors.New("no such process")
	}
	if err := procStopSequence(kill, func() bool { return true }, func() bool { return false }); err != nil {
		t.Fatalf("stopped-but-gone should be success, got %v", err)
	}
}

// A genuinely failing forced pass on a live process is still an error.
func TestProcStopSequenceForcedFailure(t *testing.T) {
	kill := func(force bool) error {
		if !force {
			return errors.New("graceful failed")
		}
		return errors.New("access denied")
	}
	if err := procStopSequence(kill, func() bool { return false }, func() bool { return false }); err == nil {
		t.Fatal("expected forced failure to surface")
	}
}
