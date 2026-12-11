package delegation

import (
	"context"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/agent"
)

// steerHookProvider steers the live run from inside its first provider call —
// the moment the child is certainly running — the way the host does after a
// parent sees the run appear. Its second request carries any guidance that
// was admitted at the next tool boundary.
type steerHookProvider struct {
	*scriptedProvider
	onFirst func()
}

func (p *steerHookProvider) Stream(ctx context.Context, req provider.Request) (<-chan provider.Chunk, error) {
	if len(p.requests) == 0 && p.onFirst != nil {
		p.onFirst()
	}
	return p.scriptedProvider.Stream(ctx, req)
}

// A running child offers its Steerer to the registry under its ref, and a
// parent holding that ref can guide it at the next tool boundary. 27.7 G-1:
// the runner wires agent.Options.OnStart so the live child can be steered.
func TestRunnerRegistersTheLiveChildSteererUnderItsRef(t *testing.T) {
	store := NewSubagentStore(testenv.TempDir(t))
	base := &scriptedProvider{answers: []string{"first answer", "second answer"}}
	prov := &steerHookProvider{scriptedProvider: base}
	runner := NewRunner(RunnerOptions{
		Registry:      testToolRegistry(),
		Provider:      prov,
		Store:         store,
		WorkspaceRoot: testenv.TempDir(t),
		MaxDepth:      1,
		RunOptions: func(context.Context, int, *provider.Pricing, int, int) agent.Options {
			return agent.Options{MaxSteps: 4}
		},
	})
	ctx := agent.WithParentSession(context.Background(), "parent-session")
	started, err := runner.Begin(ctx, RunSpec{Task: "first task", Tools: []string{"read_file"}})
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	ref := started.Ref()
	prov.onFirst = func() {
		if !runner.Steer(ref, "focus on the failing test") {
			t.Error("the running child did not accept the steer")
		}
	}
	if _, err := started.Run(ctx); err != nil {
		t.Fatalf("run: %v", err)
	}
	if len(base.requests) < 2 {
		t.Fatalf("got %d requests, want a second one carrying the steer", len(base.requests))
	}
	seen := requestText(base.requestAt(1))
	if !strings.Contains(seen, "focus on the failing test") {
		t.Fatalf("the child never read the steer at its tool boundary:\n%s", seen)
	}
	// The run has ended: its steerer is gone and a new steer cannot land.
	if runner.Steer(ref, "too late") {
		t.Fatal("a finished run still accepted a steer")
	}
}

// Two concurrent children keep separate steerers: a correction to A must not
// land in B's inbox.
func TestSteerIsKeyedByRef(t *testing.T) {
	reg := newSteererRegistry()
	a := &recordingSteerer{}
	b := &recordingSteerer{}
	slotA := reg.bind("sa_a")
	slotA.set(a)
	slotB := reg.bind("sa_b")
	slotB.set(b)

	if !reg.steer("sa_a", "fix A") {
		t.Fatal("steering A should be accepted")
	}
	if len(a.texts) != 1 || a.texts[0] != "fix A" {
		t.Fatalf("A got %v, want [fix A]", a.texts)
	}
	if len(b.texts) != 0 {
		t.Fatalf("B got %v, want nothing — A's steer leaked across refs", b.texts)
	}
	if reg.steer("sa_missing", "nobody") {
		t.Fatal("steering an unknown ref must say nothing took it")
	}

	// Unbinding by slot identity leaves a later binding of the same ref alone.
	reg.unbind("sa_a", slotA)
	if reg.steer("sa_a", "too late") {
		t.Fatal("a run that ended must not accept a steer")
	}
	c := &recordingSteerer{}
	newSlot := reg.bind("sa_a")
	newSlot.set(c)
	if !reg.steer("sa_a", "next run") || len(c.texts) != 1 || c.texts[0] != "next run" {
		t.Fatalf("the next run under the ref did not get its steer: %v", c.texts)
	}
	stale := &recordingSteerer{}
	slotA.set(stale)
	reg.unbind("sa_a", slotA) // a stale slot must not unbind the current one
	if !reg.steer("sa_a", "still here") || len(c.texts) != 2 {
		t.Fatal("a stale unbind removed the current run's steerer")
	}
}

type recordingSteerer struct {
	texts []string
}

func (s *recordingSteerer) Steer(text string) bool {
	s.texts = append(s.texts, text)
	return true
}

func (s *recordingSteerer) SteerHostNotice(text string) bool {
	s.texts = append(s.texts, text)
	return true
}
