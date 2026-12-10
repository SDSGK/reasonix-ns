package writeclaim

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
)

func TestGrantCarriesTheDeclaredSetToTheToolsThatReadIt(t *testing.T) {
	root := testenv.TempDir(t)
	declared := WritePathSet{WholeWorkspace: true, WorkspaceRoot: root, Optimistic: true}
	ctx := WithGrant(context.Background(), NewWriteGrant(declared))

	got := SubagentWriteGrant(ctx)
	if got == nil {
		t.Fatal("grant not readable from the context")
	}
	if !got.Declared().Optimistic {
		t.Fatal("declared set lost its optimistic mark")
	}
	if got.Declared().WorkspaceRoot != root {
		t.Fatalf("workspace root = %q, want %q", got.Declared().WorkspaceRoot, root)
	}
	if SubagentWriteGrant(context.Background()) != nil {
		t.Fatal("a context without a grant must read as none")
	}
}

func TestGrantScopeIsTheDeclaredSetUntilSomethingIsGranted(t *testing.T) {
	declared := WritePathSet{WholeWorkspace: true, WorkspaceRoot: testenv.TempDir(t)}
	grant := NewWriteGrant(declared)

	if !grant.Declared().WholeWorkspace {
		t.Fatal("declared set should read back whole-workspace")
	}
	grant.Add("/tmp")
	if len(grant.Granted()) != 1 {
		t.Fatalf("granted = %v, want one path", grant.Granted())
	}
	if len(grant.Scope().Paths) != 1 {
		t.Fatalf("scope paths = %v, want the granted one", grant.Scope().Paths)
	}
}

// An optimistic claim reserves nothing up front, so two of them do not collide;
// a strict one holds the whole workspace and collides with every writer.
func TestOptimisticClaimsDoNotCollideWhileStrictOnesDo(t *testing.T) {
	root := testenv.TempDir(t)
	strict := WritePathSet{WholeWorkspace: true, WorkspaceRoot: root}
	optimistic := WritePathSet{WholeWorkspace: true, WorkspaceRoot: root, Optimistic: true}

	if strict.Overlaps(optimistic) || optimistic.Overlaps(strict) {
		t.Fatal("an optimistic claim must not collide with a strict one")
	}
	if !strict.Overlaps(strict) {
		t.Fatal("two strict claims on the same workspace must collide")
	}
}

// The path a write takes while it runs is what keeps two optimistic writers
// from writing the same file at once.
func TestOptimisticWritersStillCollideOnOnePath(t *testing.T) {
	root := testenv.TempDir(t)
	a := WritePathSet{Paths: []string{filepath.Join(root, "a.md")}}
	b := WritePathSet{Paths: []string{filepath.Join(root, "a.md")}}
	c := WritePathSet{Paths: []string{filepath.Join(root, "b.md")}}

	if !a.Overlaps(b) {
		t.Fatal("one path claimed twice must collide")
	}
	if a.Overlaps(c) {
		t.Fatal("two different paths must not collide")
	}
}

// A file a write lands on is a path the claim must answer for, even when the
// claim is whole-workspace: that is what tells a run whether it may write
// there at all.
func TestWholeWorkspaceClaimAnswersForAnyPathUnderIt(t *testing.T) {
	root := testenv.TempDir(t)
	if err := os.WriteFile(filepath.Join(root, "a.md"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	claim, err := WholeWorkspaceWriteClaim(root)
	if err != nil {
		t.Fatal(err)
	}
	if !claim.AllowsPath(filepath.Join(root, "a.md")) {
		t.Fatal("a path under the workspace must be allowed")
	}
	if claim.AllowsPath(filepath.Join(testenv.TempDir(t), "elsewhere.md")) {
		t.Fatal("a path outside the workspace must not be allowed")
	}
}

func TestWithGrantIgnoresANilGrant(t *testing.T) {
	ctx := context.Background()
	if WithGrant(ctx, nil) != ctx {
		t.Fatal("a nil grant must leave the context as it was")
	}
}

func TestGrantReadIsSafeOnANilPointer(t *testing.T) {
	var g *WriteGrant
	if !g.Declared().Empty() {
		t.Fatal("a nil grant must read as an empty claim")
	}
	if g.Scope().Empty() != true {
		t.Fatal("a nil grant must read as an empty scope")
	}
}

// A grant records what a user allowed a run to reach that the run did not
// declare: the path is outside the declared set by definition, which is why
// it is kept apart from it.
func TestGrantAddRecordsAPathOutsideTheDeclaredSet(t *testing.T) {
	root := testenv.TempDir(t)
	declared := WritePathSet{Paths: []string{filepath.Join(root, "a.md")}}
	grant := NewWriteGrant(declared)
	grant.Add(filepath.Join(root, "b.md"))
	if len(grant.Granted()) != 1 {
		t.Fatalf("granted = %v, want the path the user allowed", grant.Granted())
	}
	if len(grant.Scope().Paths) != 2 {
		t.Fatalf("scope paths = %v, want the declared one and the granted one", grant.Scope().Paths)
	}
}

// Add stores the path the link resolves to, not the spelling it arrived as: a
// declared root is stored resolved, so a link kept as written would match
// nothing that reaches it resolved.
func TestGrantAddKeepsAGeneratedPathThatResolves(t *testing.T) {
	root := testenv.TempDir(t)
	real := filepath.Join(root, "real.md")
	if err := os.WriteFile(real, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "link.md")
	if err := os.Symlink(real, link); err != nil {
		t.Skipf("symlink unsupported: %v", err)
	}
	// Declared something else, so the link is outside it on every platform: where
	// the temp root is itself a symlink, the resolved path may already be what a
	// declared real.md stored, and the case would prove nothing.
	grant := NewWriteGrant(WritePathSet{Paths: []string{filepath.Join(root, "declared-only.md")}})
	grant.Add(link)
	granted := grant.Granted()
	if len(granted) != 1 {
		t.Fatalf("granted = %v, want the resolved path", granted)
	}
	resolved, err := filepath.EvalSymlinks(link)
	if err != nil {
		t.Fatal(err)
	}
	if granted[0] != resolved {
		t.Fatalf("granted = %q, want the resolved path %q", granted[0], resolved)
	}
}

func TestGrantIsUsableAcrossItsOwnLifetime(t *testing.T) {
	grant := NewWriteGrant(WritePathSet{WholeWorkspace: true, WorkspaceRoot: testenv.TempDir(t)})
	done := make(chan struct{})
	go func() {
		defer close(done)
		for range 10 {
			_ = grant.Declared()
			_ = grant.Scope()
		}
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("grant reads did not finish")
	}
}
