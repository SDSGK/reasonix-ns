package control

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/provider"
	"reasonix/internal/state/projectwiki"
)

// narrativeProvider answers every request with the same prose and counts the
// requests it was asked for.
type narrativeProvider struct {
	answer string
	err    error
	calls  atomic.Int32
}

func (p *narrativeProvider) Name() string { return "narrative" }

func (p *narrativeProvider) Stream(ctx context.Context, req provider.Request) (<-chan provider.Chunk, error) {
	p.calls.Add(1)
	if p.err != nil {
		return nil, p.err
	}
	ch := make(chan provider.Chunk, 2)
	ch <- provider.Chunk{Type: provider.ChunkText, Text: p.answer}
	ch <- provider.Chunk{Type: provider.ChunkDone}
	close(ch)
	return ch, nil
}

func narrativeResolver(prov provider.Provider) *provider.StaticResolver {
	return &provider.StaticResolver{
		Descriptors: []provider.Descriptor{{Ref: "narrative/demo"}},
		Providers:   map[string]provider.Provider{"narrative/demo": prov},
	}
}

func projectWithWiki(t *testing.T) string {
	t.Helper()
	root := testenv.TempDir(t)
	if err := os.WriteFile(filepath.Join(root, "go.mod"), []byte("module demo\n\ngo 1.22\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	facts, err := projectwiki.Scan(root)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	if err := projectwiki.Save(root, facts); err != nil {
		t.Fatalf("save: %v", err)
	}
	return root
}

// A session that ends leaves the project with a sentence about itself: the
// scan reads the tree, and a model says what it is for.
func TestEndingASessionWritesTheProjectsNarrative(t *testing.T) {
	root := projectWithWiki(t)
	prov := &narrativeProvider{answer: "A demo service that serves HTTP.\nIt has one entry point."}
	n := &projectWikiNarrator{resolver: narrativeResolver(prov), modelRef: "narrative/demo"}

	n.rewrite(root)

	facts, ok, err := projectwiki.Load(root)
	if err != nil || !ok {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
	if facts.Summary == "" {
		t.Fatal("the project was left with no narrative")
	}
	if prov.calls.Load() != 1 {
		t.Fatalf("the model was asked %d times, want once", prov.calls.Load())
	}
}

// The narrative is written once per session: a teardown that runs twice does
// not pay for the call twice.
func TestTheNarrativeIsWrittenOncePerSession(t *testing.T) {
	root := projectWithWiki(t)
	prov := &narrativeProvider{answer: "A demo service."}
	n := &projectWikiNarrator{resolver: narrativeResolver(prov), modelRef: "narrative/demo"}

	n.rewrite(root)
	n.rewrite(root)

	if prov.calls.Load() != 1 {
		t.Fatalf("the model was asked %d times, want once", prov.calls.Load())
	}
}

// A model that fails leaves the narrative that was there: a stale account of
// the project beats none.
func TestAFailedNarrativeLeavesTheOldOneAlone(t *testing.T) {
	root := projectWithWiki(t)
	if _, err := projectwiki.UpdateSummary(root, "the old account"); err != nil {
		t.Fatalf("UpdateSummary: %v", err)
	}
	prov := &narrativeProvider{err: errors.New("the provider is down")}
	n := &projectWikiNarrator{resolver: narrativeResolver(prov), modelRef: "narrative/demo"}

	n.rewrite(root)

	facts, ok, err := projectwiki.Load(root)
	if err != nil || !ok {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
	if facts.Summary != "the old account" {
		t.Fatalf("summary = %q, want the old account", facts.Summary)
	}
}

// A project with no wiki has nothing to describe, and no model is asked.
func TestAProjectWithNoWikiAsksNoModel(t *testing.T) {
	root := testenv.TempDir(t)
	prov := &narrativeProvider{answer: "nothing"}
	n := &projectWikiNarrator{resolver: narrativeResolver(prov), modelRef: "narrative/demo"}

	n.rewrite(root)

	if prov.calls.Load() != 0 {
		t.Fatalf("the model was asked %d times for a project with no wiki", prov.calls.Load())
	}
}

// The call is bounded: a provider that never answers does not hold the
// session's teardown.
func TestTheNarrativeCallIsBounded(t *testing.T) {
	root := projectWithWiki(t)
	slow := &narrativeProvider{answer: "slow"}
	n := &projectWikiNarrator{resolver: narrativeResolver(slow), modelRef: "narrative/demo"}

	done := make(chan struct{})
	go func() {
		n.rewrite(root)
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(narrativeTimeout + 5*time.Second):
		t.Fatal("the narrative did not give up")
	}
}
