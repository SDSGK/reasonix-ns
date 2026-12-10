package delegation

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/runtime/writeclaim"
	"reasonix/internal/state/sessionstore"
)

// gatedProvider holds every round open until the test releases it, so a test
// can look at a dispatched run while it is still working.
type gatedProvider struct {
	mu       sync.Mutex
	answers  []string
	requests []provider.Request
	active   int
	peak     int

	open  chan struct{}
	once  sync.Once
	began chan struct{}
	probe func(context.Context)
}

func newGatedProvider(answers ...string) *gatedProvider {
	return &gatedProvider{answers: answers, open: make(chan struct{}), began: make(chan struct{}, 32)}
}

func (p *gatedProvider) Name() string { return "delegation-gated" }

func (p *gatedProvider) Stream(ctx context.Context, req provider.Request) (<-chan provider.Chunk, error) {
	p.mu.Lock()
	p.requests = append(p.requests, req)
	p.active++
	if p.active > p.peak {
		p.peak = p.active
	}
	answer := "an answer"
	if len(p.answers) > 0 {
		answer = p.answers[0]
		p.answers = p.answers[1:]
	}
	p.mu.Unlock()
	if p.probe != nil {
		p.probe(ctx)
	}
	select {
	case p.began <- struct{}{}:
	default:
	}
	select {
	case <-p.open:
	case <-ctx.Done():
		p.mu.Lock()
		p.active--
		p.mu.Unlock()
		return nil, ctx.Err()
	}
	p.mu.Lock()
	p.active--
	p.mu.Unlock()

	ch := make(chan provider.Chunk, 2)
	ch <- provider.Chunk{Type: provider.ChunkText, Text: answer}
	ch <- provider.Chunk{Type: provider.ChunkDone}
	close(ch)
	return ch, nil
}

// release lets every round that is waiting answer, and every later one too.
func (p *gatedProvider) release() { p.once.Do(func() { close(p.open) }) }

func (p *gatedProvider) rounds() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.requests)
}

func (p *gatedProvider) peakConcurrency() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.peak
}

func (p *gatedProvider) awaitRound(t *testing.T) {
	t.Helper()
	select {
	case <-p.began:
	case <-time.After(5 * time.Second):
		t.Fatal("no dispatched sub-agent reached the provider")
	}
}

// recordingSink keeps every event the parent session was handed.
type recordingSink struct {
	mu     sync.Mutex
	events []event.Event
}

func (s *recordingSink) Emit(e event.Event) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.events = append(s.events, e)
}

// phases lists the sub-agent status phases the parent was told about for one
// child card, in the order they arrived.
func (s *recordingSink) phases(id string) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []string
	for _, e := range s.events {
		if e.Kind != event.ToolProgress || e.Tool.Name != event.SubagentProgressStatusName || e.Tool.ID != id {
			continue
		}
		out = append(out, e.Tool.Output)
	}
	return out
}

func asyncSpawner(t *testing.T, prov provider.Provider, pool *writeclaim.SubagentScheduler, life context.Context) (*Spawner, *SubagentStore, string) {
	t.Helper()
	return asyncSpawnerWithClaims(t, prov, pool, life, false)
}

// asyncSpawnerWithClaims opens a spawner whose writers hold the whole workspace
// (strict) or only the path they are writing (optimistic).
func asyncSpawnerWithClaims(t *testing.T, prov provider.Provider, pool *writeclaim.SubagentScheduler, life context.Context, optimistic bool) (*Spawner, *SubagentStore, string) {
	t.Helper()
	store := NewSubagentStore(testenv.TempDir(t))
	root := testenv.TempDir(t)
	runner := NewRunner(RunnerOptions{
		Registry:      testToolRegistry(),
		Provider:      prov,
		Store:         store,
		WorkspaceRoot: root,
		MaxDepth:      1,
		RunOptions: func(context.Context, int, *provider.Pricing, int, int) agent.Options {
			return agent.Options{MaxSteps: 4}
		},
		Life:             life,
		Scheduler:        pool,
		OptimisticClaims: optimistic,
	})
	return NewSpawner(runner), store, root
}

// asyncParent is a parent turn: it names the session the runs belong to, the
// call that opened them and the stream they report on.
func asyncParent(sink event.Sink, planMode bool) context.Context {
	ctx := agent.WithParentSession(context.Background(), "parent-session")
	return agent.WithCallContext(ctx, "call-1", sink, nil, planMode)
}

func dispatch(t *testing.T, spawner *Spawner, ctx context.Context, args string) []spawnResult {
	t.Helper()
	out, err := spawner.Execute(ctx, json.RawMessage(args))
	if err != nil {
		t.Fatalf("spawn: %v", err)
	}
	var parsed struct {
		Agents  []spawnResult `json:"agents"`
		Pending string        `json:"note"`
	}
	if err := json.Unmarshal([]byte(out), &parsed); err != nil {
		t.Fatalf("read the spawn result: %v", err)
	}
	if !strings.Contains(parsed.Pending, spawnReadToolRef) {
		t.Fatalf("the result does not tell the model where the answers come from: %q", parsed.Pending)
	}
	return parsed.Agents
}

func readSubagentAnswer(t *testing.T, store *SubagentStore, root, ref string) string {
	t.Helper()
	tool := NewSubagentResultTool(store, root)
	ctx := agent.WithParentSession(context.Background(), "parent-session")
	out, err := tool.Execute(ctx, json.RawMessage(`{"ref":"`+ref+`"}`))
	if err != nil {
		t.Fatalf("read_subagent_result: %v", err)
	}
	return out
}

// The call answers as soon as every task has a reference: the runs are still
// working, and nothing in the result pretends to be an answer.
func TestSpawnReturnsWhileTheSubAgentsAreStillWorking(t *testing.T) {
	prov := newGatedProvider("first answer", "second answer")
	spawner, _, _ := asyncSpawner(t, prov, nil, context.Background())

	agents := dispatch(t, spawner, asyncParent(&recordingSink{}, false),
		`{"tasks":[{"title":"a","task":"task one"},{"title":"b","task":"task two"}]}`)
	if len(agents) != 2 {
		t.Fatalf("the call dispatched %d tasks, want 2", len(agents))
	}
	for i, a := range agents {
		if a.Ref == "" || !sessionstore.ValidSubagentRef(a.Ref) {
			t.Fatalf("task %d answered ref %q, want a sub-agent reference", i+1, a.Ref)
		}
		if a.Status != spawnStatusRunning {
			t.Fatalf("task %d answered status %q, want %q", i+1, a.Status, spawnStatusRunning)
		}
	}
	// The call returned with both rounds still held open by the provider.
	prov.awaitRound(t)
	if got := prov.rounds(); got == 0 {
		t.Fatal("no sub-agent reached the provider")
	}
	prov.release()
	spawner.AwaitDispatched()
}

// A dispatched run reports its own phases and how it ended on the parent
// session's stream, so the parent UI sees the completion without polling.
func TestACompletedSubAgentTellsTheParentSession(t *testing.T) {
	prov := newGatedProvider("the answer")
	sink := &recordingSink{}
	spawner, _, _ := asyncSpawner(t, prov, nil, context.Background())

	dispatch(t, spawner, asyncParent(sink, false), `{"tasks":[{"title":"a","task":"task one"}]}`)
	prov.release()
	spawner.AwaitDispatched()

	phases := sink.phases("call-1/0")
	if len(phases) == 0 || phases[len(phases)-1] != childPhaseCompleted {
		t.Fatalf("the parent was told %v, want the run to end in %q", phases, childPhaseCompleted)
	}
}

// The answer a dispatched run produced is read back by its reference, which is
// what the pending result told the model to do.
func TestTheDispatchedAnswerIsReadBackByReference(t *testing.T) {
	prov := newGatedProvider("the full answer the parent needs")
	spawner, store, root := asyncSpawner(t, prov, nil, context.Background())

	agents := dispatch(t, spawner, asyncParent(&recordingSink{}, false), `{"tasks":[{"title":"a","task":"task one"}]}`)
	prov.release()
	spawner.AwaitDispatched()

	if got := readSubagentAnswer(t, store, root, agents[0].Ref); !strings.Contains(got, "the full answer the parent needs") {
		t.Fatalf("read_subagent_result returned %q, want the run's answer", got)
	}
}

// Reading a reference whose run is still working says so, rather than handing
// back nothing the model could mistake for a result.
func TestReadingARunThatIsStillWorkingSaysSo(t *testing.T) {
	prov := newGatedProvider("an answer")
	spawner, store, root := asyncSpawner(t, prov, nil, context.Background())

	agents := dispatch(t, spawner, asyncParent(&recordingSink{}, false), `{"tasks":[{"title":"a","task":"task one"}]}`)
	prov.awaitRound(t)

	tool := NewSubagentResultTool(store, root)
	ctx := agent.WithParentSession(context.Background(), "parent-session")
	_, err := tool.Execute(ctx, json.RawMessage(`{"ref":"`+agents[0].Ref+`"}`))
	if err == nil || !strings.Contains(err.Error(), "still running") {
		t.Fatalf("reading a working run: %v, want it to say the answer is not ready", err)
	}
	prov.release()
	spawner.AwaitDispatched()
}

// Dispatched runs go through the session pool: a batch wider than the pool
// queues instead of opening one provider request per task.
func TestTheSchedulerBoundsHowManySubAgentsRunAtOnce(t *testing.T) {
	prov := newGatedProvider("one", "two", "three")
	pool := writeclaim.NewSubagentScheduler(1, 1)
	spawner, _, _ := asyncSpawner(t, prov, pool, context.Background())

	dispatch(t, spawner, asyncParent(&recordingSink{}, true),
		`{"tasks":[{"title":"a","task":"task one"},{"title":"b","task":"task two"},{"title":"c","task":"task three"}]}`)
	prov.awaitRound(t)
	// The other two are queued behind the one slot; give them the chance to
	// prove they are not waiting on the provider.
	time.Sleep(100 * time.Millisecond)
	if got := prov.rounds(); got != 1 {
		t.Fatalf("%d sub-agents reached the provider with one slot, want 1", got)
	}
	if got := pool.Queued(); got != 2 {
		t.Fatalf("%d runs are queued, want 2", got)
	}

	prov.release()
	spawner.AwaitDispatched()
	if got := prov.rounds(); got != 3 {
		t.Fatalf("%d sub-agents ran once the pool drained, want 3", got)
	}
	if got := prov.peakConcurrency(); got > 1 {
		t.Fatalf("the provider saw %d sub-agents at once with one slot", got)
	}
}

// A dispatched writer claims the workspace it may write, so two of them never
// hold it at the same time even when the pool is wide enough to allow it.
func TestTwoDispatchedWritersNeverRunAtTheSameTime(t *testing.T) {
	prov := newGatedProvider("one", "two")
	pool := writeclaim.NewSubagentScheduler(4, 4)
	spawner, _, _ := asyncSpawner(t, prov, pool, context.Background())

	dispatch(t, spawner, asyncParent(&recordingSink{}, false),
		`{"tasks":[{"title":"a","task":"task one"},{"title":"b","task":"task two"}]}`)
	prov.awaitRound(t)
	time.Sleep(100 * time.Millisecond)
	if got := prov.rounds(); got != 1 {
		t.Fatalf("%d writers ran at once on one workspace claim, want 1", got)
	}
	prov.release()
	spawner.AwaitDispatched()
	if got := prov.rounds(); got != 2 {
		t.Fatalf("%d writers ran, want 2", got)
	}
}

// The turn that dispatched a run ending does not stop it: the run finishes and
// its answer is on disk for a later round to read.
func TestASubAgentOutlivesTheTurnThatStartedIt(t *testing.T) {
	prov := newGatedProvider("the answer the later round reads")
	spawner, store, root := asyncSpawner(t, prov, nil, context.Background())

	turnCtx, endTurn := context.WithCancel(asyncParent(&recordingSink{}, false))
	agents := dispatch(t, spawner, turnCtx, `{"tasks":[{"title":"a","task":"task one"}]}`)
	prov.awaitRound(t)
	endTurn()

	prov.release()
	spawner.AwaitDispatched()

	meta, err := store.LoadMeta(agents[0].Ref)
	if err != nil || meta.Status != sessionstore.SubagentCompleted {
		t.Fatalf("stored record = %+v err=%v, want completed after the turn ended", meta, err)
	}
	if got := readSubagentAnswer(t, store, root, agents[0].Ref); !strings.Contains(got, "the answer the later round reads") {
		t.Fatalf("read_subagent_result returned %q after the turn ended", got)
	}
}

// Closing the window cancels what is still running: the run is stopped and the
// parent is told, rather than left holding a slot nothing will release.
func TestClosingTheSessionCancelsTheBackgroundSubAgents(t *testing.T) {
	prov := newGatedProvider("an answer")
	life, closeSession := context.WithCancel(context.Background())
	sink := &recordingSink{}
	spawner, store, _ := asyncSpawner(t, prov, nil, life)

	agents := dispatch(t, spawner, asyncParent(sink, false), `{"tasks":[{"title":"a","task":"task one"}]}`)
	prov.awaitRound(t)
	closeSession()
	spawner.AwaitDispatched()

	meta, err := store.LoadMeta(agents[0].Ref)
	if err != nil || meta.Status != sessionstore.SubagentFailed {
		t.Fatalf("stored record = %+v err=%v, want the run to have ended without an answer", meta, err)
	}
	phases := sink.phases("call-1/0")
	if len(phases) == 0 || phases[len(phases)-1] != childPhaseCancelled {
		t.Fatalf("the parent was told %v, want the run to end in %q", phases, childPhaseCancelled)
	}
}

// A dispatched run keeps everything the parent turn put on its context — the
// session, the call, the budget scope a root task is charged to — and drops
// only its cancellation. That is what keeps a background run inside the root
// task's budget while letting it outlive the turn.
func TestABackgroundRunKeepsTheParentsContextAndDropsItsCancellation(t *testing.T) {
	type sentinelKey struct{}
	prov := newGatedProvider("an answer")
	seen := make(chan string, 4)
	prov.probe = func(ctx context.Context) {
		value, _ := ctx.Value(sentinelKey{}).(string)
		seen <- value
	}
	spawner, _, _ := asyncSpawner(t, prov, nil, context.Background())

	turnCtx, endTurn := context.WithCancel(context.WithValue(asyncParent(&recordingSink{}, false), sentinelKey{}, "the root task's scope"))
	dispatch(t, spawner, turnCtx, `{"tasks":[{"title":"a","task":"task one"}]}`)
	prov.awaitRound(t)
	endTurn()
	prov.release()
	spawner.AwaitDispatched()

	select {
	case got := <-seen:
		if got != "the root task's scope" {
			t.Fatalf("the background run saw %q on its context, want the parent's value", got)
		}
	default:
		t.Fatal("the background run never reached the provider")
	}
}
