package delegation

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"unicode/utf8"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/agent"
)

// briefChildPrompt is the child's own prompt in these tests: the bytes a
// child gets before any brief is added.
const briefChildPrompt = "you are a child agent"

func briefSpawner(t *testing.T, tasks int) (*Spawner, *scriptedProvider, *SubagentStore) {
	t.Helper()
	store := NewSubagentStore(testenv.TempDir(t))
	prov := &scriptedProvider{}
	for range tasks {
		prov.answers = append(prov.answers, "an answer")
	}
	runner := NewRunner(RunnerOptions{
		Registry:      testToolRegistry(),
		Provider:      prov,
		Store:         store,
		WorkspaceRoot: testenv.TempDir(t),
		MaxDepth:      1,
		SystemPrompt:  briefChildPrompt,
		RunOptions: func(context.Context, int, *provider.Pricing, int, int) agent.Options {
			return agent.Options{MaxSteps: 4}
		},
		Life: context.Background(),
	})
	return NewSpawner(runner), prov, store
}

// briefSpawn dispatches a batch and waits for it: these tests read what the
// children were given, which only exists once the background runs are over.
func briefSpawn(t *testing.T, spawner *Spawner, args string) string {
	t.Helper()
	out, err := spawner.Execute(briefContext(), json.RawMessage(args))
	if err != nil {
		t.Fatalf("spawn: %v", err)
	}
	spawner.AwaitDispatched()
	return out
}

// briefContext is a parent turn: it names the session the runs belong to and
// the call that opened them.
func briefContext() context.Context {
	ctx := agent.WithParentSession(context.Background(), "parent-session")
	return agent.WithCallContext(ctx, "call-1", event.Discard, nil, false)
}

func briefRequestWith(prov *scriptedProvider, want string) provider.Request {
	prov.mu.Lock()
	defer prov.mu.Unlock()
	for _, req := range prov.requests {
		if strings.Contains(requestText(req), want) {
			return req
		}
	}
	return provider.Request{}
}

func briefSystemText(req provider.Request) string {
	for _, m := range req.Messages {
		if m.Role == provider.RoleSystem {
			return m.Content
		}
	}
	return ""
}

func briefRefs(t *testing.T, out string) []string {
	t.Helper()
	var parsed struct {
		Agents []struct {
			Ref    string `json:"ref"`
			Status string `json:"status"`
		} `json:"agents"`
	}
	if err := json.Unmarshal([]byte(out), &parsed); err != nil {
		t.Fatalf("read the spawn result: %v", err)
	}
	refs := make([]string, 0, len(parsed.Agents))
	for _, a := range parsed.Agents {
		if a.Ref == "" || a.Status != spawnStatusRunning {
			t.Fatalf("a task was not dispatched: ref=%q status=%q", a.Ref, a.Status)
		}
		refs = append(refs, a.Ref)
	}
	return refs
}

// The brief is the only thing the child gets of the parent's knowledge: it
// has to arrive in the child's prompt.
func TestTheBriefReachesTheChild(t *testing.T) {
	spawner, prov, _ := briefSpawner(t, 1)
	out := briefSpawn(t, spawner, `{"context":"## 任务结论\nThe parser lives in internal/x.go.","tasks":[{"title":"audit","task":"audit the parser"}]}`)
	if len(briefRefs(t, out)) != 1 {
		t.Fatalf("the call ran %d tasks, want 1", len(briefRefs(t, out)))
	}
	sys := briefSystemText(briefRequestWith(prov, "audit the parser"))
	if !strings.Contains(sys, briefOpen) {
		t.Fatalf("the child's prompt carries no brief block:\n%s", sys)
	}
	if !strings.Contains(sys, "The parser lives in internal/x.go.") {
		t.Fatalf("the child's prompt lost the brief:\n%s", sys)
	}
}

// One brief, one batch: every child in the call reads the same bytes, so the
// provider's cache holds one prompt for the whole batch.
func TestTheBatchSharesOneBrief(t *testing.T) {
	spawner, prov, _ := briefSpawner(t, 2)
	out := briefSpawn(t, spawner, `{"context":"the shared brief","tasks":[{"title":"a","task":"task one"},{"title":"b","task":"task two"}]}`)
	if len(briefRefs(t, out)) != 2 {
		t.Fatalf("the call ran %d tasks, want 2", len(briefRefs(t, out)))
	}
	one := briefSystemText(briefRequestWith(prov, "task one"))
	two := briefSystemText(briefRequestWith(prov, "task two"))
	if one != two {
		t.Fatalf("two children of one batch read different prompts:\n%s\n---\n%s", one, two)
	}
	if !strings.Contains(one, "the shared brief") {
		t.Fatalf("the batch's children read no brief:\n%s", one)
	}
}

// Without a brief the child's prompt is byte for byte what it was before the
// brief existed.
func TestWithoutABriefNothingIsInjected(t *testing.T) {
	spawner, prov, _ := briefSpawner(t, 1)
	out := briefSpawn(t, spawner, `{"tasks":[{"title":"a","task":"task one"}]}`)
	if len(briefRefs(t, out)) != 1 {
		t.Fatalf("the call ran %d tasks, want 1", len(briefRefs(t, out)))
	}
	sys := briefSystemText(briefRequestWith(prov, "task one"))
	if sys != briefChildPrompt {
		t.Fatalf("the child's prompt changed without a brief:\n%q", sys)
	}
}

// A brief longer than the budget is cut, and the cut says so.
func TestAnOverlongBriefIsTruncated(t *testing.T) {
	spawner, prov, _ := briefSpawner(t, 1)
	long := strings.Repeat("x", 6000)
	out := briefSpawn(t, spawner, `{"context":"`+long+`","tasks":[{"title":"a","task":"task one"}]}`)
	if len(briefRefs(t, out)) != 1 {
		t.Fatalf("the call ran %d tasks, want 1", len(briefRefs(t, out)))
	}
	sys := briefSystemText(briefRequestWith(prov, "task one"))
	at := strings.Index(sys, briefOpen)
	if at < 0 {
		t.Fatalf("the child's prompt carries no brief block:\n%s", sys)
	}
	block := sys[at:]
	if got := utf8.RuneCountInString(block); got > maxBriefRunes {
		t.Fatalf("the brief block is %d runes, want at most %d", got, maxBriefRunes)
	}
	if !strings.Contains(block, briefCut) {
		t.Fatalf("a cut brief does not say it was cut:\n%s", block)
	}
}

// A task that brings its own brief uses that one: the call's shared brief is
// what a task without one gets.
func TestATaskBriefReplacesTheSharedOne(t *testing.T) {
	spawner, prov, _ := briefSpawner(t, 2)
	out := briefSpawn(t, spawner, `{"context":"the shared brief","tasks":[{"title":"a","task":"task one","context":"the first task's own brief"},{"title":"b","task":"task two"}]}`)
	if len(briefRefs(t, out)) != 2 {
		t.Fatalf("the call ran %d tasks, want 2", len(briefRefs(t, out)))
	}
	own := briefSystemText(briefRequestWith(prov, "task one"))
	if !strings.Contains(own, "the first task's own brief") || strings.Contains(own, "the shared brief") {
		t.Fatalf("the task's own brief did not replace the shared one:\n%s", own)
	}
	shared := briefSystemText(briefRequestWith(prov, "task two"))
	if !strings.Contains(shared, "the shared brief") {
		t.Fatalf("the task without a brief of its own lost the shared one:\n%s", shared)
	}
}

// The brief is bounded once for the batch and once for the child that reads
// it: bounding it twice must leave it alone.
func TestBoundingTheBriefTwiceChangesNothing(t *testing.T) {
	once := boundedBrief(strings.Repeat("x", 6000))
	if twice := boundedBrief(once); twice != once {
		t.Fatalf("bounding a bounded brief changed it")
	}
	if got := utf8.RuneCountInString(once); got > maxBriefRunes {
		t.Fatalf("a bounded brief is %d runes, want at most %d", got, maxBriefRunes)
	}
}

// The record says the child inherited something from the parent, and names
// the call it came from.
func TestTheRecordSaysTheChildInheritedFromTheParent(t *testing.T) {
	spawner, _, store := briefSpawner(t, 1)
	out := briefSpawn(t, spawner, `{"context":"the shared brief","tasks":[{"title":"a","task":"task one"}]}`)
	refs := briefRefs(t, out)
	meta, err := store.LoadMeta(refs[0])
	if err != nil {
		t.Fatalf("read the record: %v", err)
	}
	if !meta.Capsule.Inherited.ParentConversation {
		t.Fatal("the record does not say the child inherited from the parent")
	}
	if len(meta.Capsule.Inherited.UpstreamFrom) != 1 || meta.Capsule.Inherited.UpstreamFrom[0] != "call-1" {
		t.Fatalf("the record names no upstream: %v", meta.Capsule.Inherited.UpstreamFrom)
	}
}

// A child that inherited nothing says so: the flag is a decision, not an
// accident.
func TestWithoutABriefTheChildInheritedNothing(t *testing.T) {
	spawner, _, store := briefSpawner(t, 1)
	out := briefSpawn(t, spawner, `{"tasks":[{"title":"a","task":"task one"}]}`)
	refs := briefRefs(t, out)
	meta, err := store.LoadMeta(refs[0])
	if err != nil {
		t.Fatalf("read the record: %v", err)
	}
	if meta.Capsule.Inherited.ParentConversation {
		t.Fatal("the record says the child inherited from the parent when no brief was sent")
	}
	if meta.Capsule.Inherited.HasUpstream() {
		t.Fatalf("the record names an upstream: %v", meta.Capsule.Inherited.UpstreamFrom)
	}
}

// The capsule answers afterwards what a child was given: two briefs are two
// runs, and the same brief is the same run.
func TestTheCapsuleTellsTwoBriefsApart(t *testing.T) {
	spawner, _, store := briefSpawner(t, 2)
	first := briefSpawn(t, spawner, `{"context":"the first brief","tasks":[{"title":"a","task":"task one"}]}`)
	second := briefSpawn(t, spawner, `{"context":"the second brief","tasks":[{"title":"a","task":"task one"}]}`)
	one, err := store.LoadMeta(briefRefs(t, first)[0])
	if err != nil {
		t.Fatalf("read the first record: %v", err)
	}
	two, err := store.LoadMeta(briefRefs(t, second)[0])
	if err != nil {
		t.Fatalf("read the second record: %v", err)
	}
	if one.CapsuleHash == two.CapsuleHash {
		t.Fatal("two different briefs share one capsule hash: the record cannot say what the child was given")
	}
}
