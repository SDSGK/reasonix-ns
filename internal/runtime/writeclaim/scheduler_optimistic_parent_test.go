package writeclaim

import (
	"testing"

	"reasonix/internal/base/testenv"
)

// An optimistic writer reserves nothing up front, so the parent's write to the
// same path is not refused. This is what a dispatched child does under the
// optimistic setting, and it is the difference between a batch that runs and a
// batch that holds the workspace away from the conversation that spawned it.
//
// The strict counterpart — a whole-workspace claim that does block the
// parent — is TestStrictWholeWorkspaceWriterStillBlocksTheParent.
func TestOptimisticWholeWorkspaceWriterDoesNotBlockTheParent(t *testing.T) {
	root := testenv.TempDir(t)
	s := NewSubagentScheduler(4, 2)
	whole, _ := WholeWorkspaceWriteClaim(root)
	whole.Optimistic = true
	release, err := s.Acquire(t.Context(), AcquireRequest{Writer: true, WritePaths: whole, Label: "child"})
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	a, _ := NormalizeWritePaths(root, []string{"a.txt"})
	reserve, err := s.ReserveWrite(a)
	if err != nil {
		t.Fatalf("an optimistic child blocked the parent's own write: %v", err)
	}
	reserve()
}
