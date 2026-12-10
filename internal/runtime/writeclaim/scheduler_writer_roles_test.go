package writeclaim

import (
	"context"
	"errors"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
)

// The parent's own write is the one the user is waiting on. A background run
// writing the same file is over in a moment, so the parent waits for it
// instead of being refused: a refusal here is the conversation losing a turn
// to work nobody is reading.
func TestTheParentWaitsForABackgroundRunsWriteInsteadOfBeingRefused(t *testing.T) {
	root := testenv.TempDir(t)
	s := NewSubagentScheduler(4, 4)
	a, _ := NormalizeWritePaths(root, []string{"a.md"})

	child, err := s.ReserveWriteFor(t.Context(), WriteRequest{
		Paths: a, Role: RoleChild, WaitFor: ChildWriteWait(),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer child()

	go func() {
		time.Sleep(50 * time.Millisecond)
		child()
	}()

	release, err := s.ReserveWriteFor(t.Context(), WriteRequest{
		Paths: a, Role: RoleParent, WaitFor: ParentWriteWait(),
	})
	if err != nil {
		t.Fatalf("the parent's write was refused a background run's write: %v", err)
	}
	release()
}

// The other way round is not symmetric. A child does not wait for the parent:
// the parent is the conversation, and a background run that cannot write one
// path is told so and picks another.
func TestABackgroundRunIsToldWhenTheParentHoldsThePath(t *testing.T) {
	root := testenv.TempDir(t)
	s := NewSubagentScheduler(4, 4)
	a, _ := NormalizeWritePaths(root, []string{"a.md"})

	parent, err := s.ReserveWriteFor(t.Context(), WriteRequest{
		Paths: a, Role: RoleParent, WaitFor: ParentWriteWait(),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer parent()

	start := time.Now()
	_, err = s.ReserveWriteFor(t.Context(), WriteRequest{
		Paths: a, Role: RoleChild, WaitFor: ChildWriteWait(),
	})
	if err == nil {
		t.Fatal("a background run wrote a path the parent holds")
	}
	if !errors.Is(err, ErrWritePathBusy) {
		t.Fatalf("err = %v, want a typed busy refusal", err)
	}
	if waited := time.Since(start); waited > time.Second {
		t.Fatalf("a background run waited %v for the parent instead of being told", waited)
	}
}

// Two background runs writing one file are the same situation seen from the
// other side: one of them waits the other out rather than failing outright.
func TestTwoBackgroundRunsWritingOnePathWaitForEachOther(t *testing.T) {
	root := testenv.TempDir(t)
	s := NewSubagentScheduler(4, 4)
	a, _ := NormalizeWritePaths(root, []string{"a.md"})

	first, err := s.ReserveWriteFor(t.Context(), WriteRequest{
		Paths: a, Role: RoleChild, WaitFor: ChildWriteWait(),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer first()

	go func() {
		time.Sleep(50 * time.Millisecond)
		first()
	}()

	second, err := s.ReserveWriteFor(t.Context(), WriteRequest{
		Paths: a, Role: RoleChild, WaitFor: ChildWriteWait(),
	})
	if err != nil {
		t.Fatalf("a background run was refused another's write outright: %v", err)
	}
	second()
}

// A background run's write in progress is not the parent's claim. The two live
// in pools of their own, so a run writing one file cannot stand in front of
// the conversation's own write to the same file — which is what the one pool
// used to do.
func TestABackgroundRunsWriteDoesNotBecomeTheParentsClaim(t *testing.T) {
	root := testenv.TempDir(t)
	s := NewSubagentScheduler(4, 4)
	a, _ := NormalizeWritePaths(root, []string{"a.md"})

	child, err := s.ReserveWriteFor(t.Context(), WriteRequest{
		Paths: a, Role: RoleChild, WaitFor: ChildWriteWait(),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer child()

	// The parent's own reservation on a different path is free.
	other, _ := NormalizeWritePaths(root, []string{"b.md"})
	release, err := s.ReserveWriteFor(t.Context(), WriteRequest{
		Paths: other, Role: RoleParent, WaitFor: ParentWriteWait(),
	})
	if err != nil {
		t.Fatalf("a background run's write blocked the parent's write elsewhere: %v", err)
	}
	release()
}

// A whole-workspace claim is a statement of reach, not of an actual write.
// The parent holds one for every bash call, and holding every run behind it
// would queue the batch behind one shell command.
func TestAParentsWholeWorkspaceWriteDoesNotQueueTheBatch(t *testing.T) {
	root := testenv.TempDir(t)
	s := NewSubagentScheduler(4, 4)
	whole, _ := WholeWorkspaceWriteClaim(root)

	release, err := s.ReserveWriteFor(t.Context(), WriteRequest{
		Paths: whole, Role: RoleParent, WaitFor: ParentWriteWait(),
	})
	if err != nil {
		t.Fatal(err)
	}
	defer release()

	named, _ := NormalizeWritePaths(root, []string{"a.md"})
	acquired, err := s.Acquire(context.Background(), AcquireRequest{
		Writer: true, WritePaths: named, Nested: true,
	})
	if err != nil {
		t.Fatalf("a background run queued behind the parent's whole-workspace write: %v", err)
	}
	acquired()
}
