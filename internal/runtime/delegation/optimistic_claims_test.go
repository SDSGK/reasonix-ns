package delegation

import (
	"context"
	"testing"
	"time"

	"reasonix/internal/runtime/writeclaim"
)

// A strict writer holds the whole workspace, so two of them are kept apart by
// that claim and run one at a time. This is the guard the strict reading rests
// on, and it must keep holding.
func TestTwoStrictWritersStillRunOneAtATime(t *testing.T) {
	prov := newGatedProvider("one", "two")
	pool := writeclaim.NewSubagentScheduler(4, 4)
	spawner, _, _ := asyncSpawnerWithClaims(t, prov, pool, context.Background(), false)

	dispatch(t, spawner, asyncParent(&recordingSink{}, false),
		`{"tasks":[{"title":"a","task":"task one"},{"title":"b","task":"task two"}]}`)
	prov.awaitRound(t)
	time.Sleep(100 * time.Millisecond)
	if got := prov.rounds(); got != 1 {
		t.Fatalf("%d strict writers ran at once on one workspace claim, want 1", got)
	}
	prov.release()
	spawner.AwaitDispatched()
	if got := prov.rounds(); got != 2 {
		t.Fatalf("%d writers ran, want 2", got)
	}
}

// An optimistic writer reserves nothing up front: it takes one path at a time
// while it writes. Two of them therefore work at once, which is what the
// setting is for — otherwise a batch of four leaves three waiting on one.
func TestTwoOptimisticWritersRunAtTheSameTime(t *testing.T) {
	prov := newGatedProvider("one", "two")
	pool := writeclaim.NewSubagentScheduler(4, 4)
	spawner, _, _ := asyncSpawnerWithClaims(t, prov, pool, context.Background(), true)

	dispatch(t, spawner, asyncParent(&recordingSink{}, false),
		`{"tasks":[{"title":"a","task":"task one"},{"title":"b","task":"task two"}]}`)
	prov.awaitRound(t)
	prov.awaitRound(t)
	if got := prov.peakConcurrency(); got != 2 {
		t.Fatalf("%d optimistic writers ran at once, want 2", got)
	}
	prov.release()
	spawner.AwaitDispatched()
	if got := prov.rounds(); got != 2 {
		t.Fatalf("%d writers ran, want 2", got)
	}
}

// Four writers are the case a batch of tasks actually produces: under a
// strict claim three of them wait for the first, which is what makes a batch
// look stuck.
func TestFourOptimisticWritersRunTogether(t *testing.T) {
	prov := newGatedProvider("a", "b", "c", "d")
	pool := writeclaim.NewSubagentScheduler(4, 4)
	spawner, _, _ := asyncSpawnerWithClaims(t, prov, pool, context.Background(), true)

	dispatch(t, spawner, asyncParent(&recordingSink{}, false),
		`{"tasks":[{"title":"a","task":"one"},{"title":"b","task":"two"},{"title":"c","task":"three"},{"title":"d","task":"four"}]}`)
	for range 4 {
		prov.awaitRound(t)
	}
	if got := prov.peakConcurrency(); got != 4 {
		t.Fatalf("%d optimistic writers ran at once, want 4", got)
	}
	prov.release()
	spawner.AwaitDispatched()
}

// The writer ceiling still bounds how many write at once under an optimistic
// claim: a run that holds only the path it is writing still opens a provider
// request, and the pool is what keeps those few.
func TestTheWriterCeilingStillBoundsOptimisticWriters(t *testing.T) {
	prov := newGatedProvider("a", "b", "c")
	pool := writeclaim.NewSubagentScheduler(4, 1)
	spawner, _, _ := asyncSpawnerWithClaims(t, prov, pool, context.Background(), true)

	dispatch(t, spawner, asyncParent(&recordingSink{}, false),
		`{"tasks":[{"title":"a","task":"one"},{"title":"b","task":"two"},{"title":"c","task":"three"}]}`)
	prov.awaitRound(t)
	time.Sleep(100 * time.Millisecond)
	if got := prov.rounds(); got != 1 {
		t.Fatalf("%d writers ran at once under a ceiling of one, want 1", got)
	}
	prov.release()
	spawner.AwaitDispatched()
}
