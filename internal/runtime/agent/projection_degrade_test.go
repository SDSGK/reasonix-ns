package agent

import (
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/state/sessionstore"
)

// A fold goes stale when the history behind it is rewritten. The generation
// before it covered less, so it often still describes the history exactly —
// and reusing it sends the difference since then instead of the whole
// conversation.
func TestAFoldThatStopsMatchingFallsBackToAnOlderOne(t *testing.T) {
	dir := testenv.TempDir(t)
	path := filepath.Join(dir, "s.jsonl")
	sess := sessionstore.NewSession("sys")
	for i := range 8 {
		sess.Add(provider.Message{Role: provider.RoleUser, Content: "user turn " + string(rune('A'+i))})
		sess.Add(provider.Message{Role: provider.RoleAssistant, Content: "answer " + string(rune('a'+i))})
	}
	msgs := sess.Snapshot()
	// The older fold covered the first four messages and still matches them.
	older := sessionstore.ContextProjection{
		Messages:          []provider.Message{{Role: provider.RoleUser, Content: "older digest"}},
		CoveredCount:      4,
		CoveredPrefixHash: sessionstore.CoveredPrefixHash(msgs, 4),
	}
	sink := &noticeSink{}
	a := New(nil, nil, sess, Options{SessionPath: path, WorkspaceID: "ws", ModelRef: "m", ContextWindow: 1_000_000}, sink)

	a.sess.win.compactionMu.Lock()
	a.sess.win.compactionState = sessionstore.CompactionState{
		SchemaVersion:  sessionstore.CompactionStateSchemaCurrent,
		PromptCacheKey: promptCacheKey("ws", sessionstore.BranchID(path), "m"),
		Projection: sessionstore.ContextProjection{
			Messages:          []provider.Message{{Role: provider.RoleUser, Content: "newest digest"}},
			CoveredCount:      8,
			CoveredPrefixHash: "stale",
		},
		PriorProjections: []sessionstore.ContextProjection{older},
	}
	a.sess.win.compactionMu.Unlock()

	visible := a.window().visibleByFullScan()
	if len(visible) != 1+len(msgs)-4 {
		t.Fatalf("degraded view = %d messages, want the older digest plus the %d messages since it", len(visible), len(msgs)-4)
	}
	if visible[0].Content != "older digest" {
		t.Fatalf("degraded view starts with %q, want the older fold's digest", visible[0].Content)
	}
	if len(visible) == len(msgs) {
		t.Fatal("the whole history was sent; the older fold should have carried it")
	}
	codes := degradedNotices(sink)
	if len(codes) != 1 || codes[0] != event.NoticeCodeFoldDegradedHistory {
		t.Fatalf("notices = %v, want one %q", codes, event.NoticeCodeFoldDegradedHistory)
	}
}

// degradedNotices collects the notices that say an older fold is carrying the
// request. The widening notices are a different statement: they say the whole
// history is being sent.
func degradedNotices(sink *noticeSink) []string {
	var codes []string
	for _, e := range sink.events {
		if e.Kind == event.Notice && e.Code == event.NoticeCodeFoldDegradedHistory {
			codes = append(codes, e.Code)
		}
	}
	return codes
}

// The older fold is only usable while it still describes the history. One
// whose covered prefix changed is not an answer, and the whole history goes
// instead — with the notice that says so.
func TestAnOlderFoldThatAlsoStoppedMatchingIsNotUsed(t *testing.T) {
	dir := testenv.TempDir(t)
	path := filepath.Join(dir, "s.jsonl")
	sess := sessionstore.NewSession("sys")
	for i := range 8 {
		sess.Add(provider.Message{Role: provider.RoleUser, Content: "user turn " + string(rune('A'+i))})
		sess.Add(provider.Message{Role: provider.RoleAssistant, Content: "answer " + string(rune('a'+i))})
	}
	msgs := sess.Snapshot()
	sink := &noticeSink{}
	a := New(nil, nil, sess, Options{SessionPath: path, WorkspaceID: "ws", ModelRef: "m", ContextWindow: 1_000_000}, sink)

	a.sess.win.compactionMu.Lock()
	a.sess.win.compactionState = sessionstore.CompactionState{
		SchemaVersion:  sessionstore.CompactionStateSchemaCurrent,
		PromptCacheKey: promptCacheKey("ws", sessionstore.BranchID(path), "m"),
		Projection: sessionstore.ContextProjection{
			Messages:          []provider.Message{{Role: provider.RoleUser, Content: "newest digest"}},
			CoveredCount:      8,
			CoveredPrefixHash: "stale",
		},
		PriorProjections: []sessionstore.ContextProjection{{
			Messages:          []provider.Message{{Role: provider.RoleUser, Content: "older digest"}},
			CoveredCount:      4,
			CoveredPrefixHash: "also-stale",
		}},
	}
	a.sess.win.compactionMu.Unlock()

	visible := a.window().visibleByFullScan()
	if len(visible) != len(msgs) {
		t.Fatalf("view = %d messages, want the whole history (%d)", len(visible), len(msgs))
	}
	codes := fallbackNotices(sink)
	if len(codes) != 1 || codes[0] != event.NoticeCodeFoldNotReusedHistory {
		t.Fatalf("notices = %v, want one %q", codes, event.NoticeCodeFoldNotReusedHistory)
	}
}

// A fold made under another model or workspace is not this conversation's,
// and neither is an older generation of it.
func TestAnOlderFoldFromAnotherLineageIsNotUsed(t *testing.T) {
	dir := testenv.TempDir(t)
	path := filepath.Join(dir, "s.jsonl")
	sess := sessionstore.NewSession("sys")
	for i := range 8 {
		sess.Add(provider.Message{Role: provider.RoleUser, Content: "user turn " + string(rune('A'+i))})
		sess.Add(provider.Message{Role: provider.RoleAssistant, Content: "answer " + string(rune('a'+i))})
	}
	msgs := sess.Snapshot()
	sink := &noticeSink{}
	a := New(nil, nil, sess, Options{SessionPath: path, WorkspaceID: "ws", ModelRef: "m", ContextWindow: 1_000_000}, sink)

	a.sess.win.compactionMu.Lock()
	a.sess.win.compactionState = sessionstore.CompactionState{
		SchemaVersion:  sessionstore.CompactionStateSchemaCurrent,
		PromptCacheKey: "other-workspace|other-session|other-model",
		Projection: sessionstore.ContextProjection{
			Messages:          []provider.Message{{Role: provider.RoleUser, Content: "newest digest"}},
			CoveredCount:      8,
			CoveredPrefixHash: "stale",
		},
		PriorProjections: []sessionstore.ContextProjection{{
			Messages:          []provider.Message{{Role: provider.RoleUser, Content: "older digest"}},
			CoveredCount:      4,
			CoveredPrefixHash: sessionstore.CoveredPrefixHash(msgs, 4),
		}},
	}
	a.sess.win.compactionMu.Unlock()

	visible := a.window().visibleByFullScan()
	if len(visible) != len(msgs) {
		t.Fatalf("view = %d messages, want the whole history (%d)", len(visible), len(msgs))
	}
	codes := fallbackNotices(sink)
	if len(codes) != 1 || codes[0] != event.NoticeCodeFoldNotReusedLineage {
		t.Fatalf("notices = %v, want one %q", codes, event.NoticeCodeFoldNotReusedLineage)
	}
}

// Installing a fold retires the one it replaced, and the retired one joins
// the chain so it can carry a later request.
func TestTheFoldBeingReplacedJoinsTheChain(t *testing.T) {
	replaced := sessionstore.ContextProjection{
		Messages:          []provider.Message{{Role: provider.RoleUser, Content: "retired"}},
		CoveredCount:      4,
		CoveredPrefixHash: "hash",
	}
	older := sessionstore.ContextProjection{
		Messages:          []provider.Message{{Role: provider.RoleUser, Content: "older"}},
		CoveredCount:      2,
		CoveredPrefixHash: "older-hash",
	}
	chain := priorProjectionChain(replaced, []sessionstore.ContextProjection{older})
	if len(chain) != 2 {
		t.Fatalf("chain = %d folds, want 2", len(chain))
	}
	if chain[0].SummaryHash != replaced.SummaryHash || chain[0].CoveredCount != 4 {
		t.Fatalf("chain starts with %+v, want the fold that was replaced", chain[0])
	}
	if chain[1].CoveredCount != 2 {
		t.Fatalf("chain then holds %+v, want the generation before it", chain[1])
	}
}

// The chain is bounded: a sidecar is not a history of every fold a
// conversation ever made.
func TestTheChainIsBounded(t *testing.T) {
	var older []sessionstore.ContextProjection
	for i := range 10 {
		older = append(older, sessionstore.ContextProjection{
			Messages:     []provider.Message{{Role: provider.RoleUser, Content: "digest"}},
			CoveredCount: i + 1,
		})
	}
	chain := priorProjectionChain(sessionstore.ContextProjection{
		Messages:     []provider.Message{{Role: provider.RoleUser, Content: "newest"}},
		CoveredCount: 99,
	}, older)
	if len(chain) != maxPriorProjections {
		t.Fatalf("chain = %d folds, want %d", len(chain), maxPriorProjections)
	}
}
