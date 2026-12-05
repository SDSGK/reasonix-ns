package agent

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/state/sessionstore"
)

// explicitFoldTranscript has three completed user turns, each large enough that
// a fold over them pays for its own summarizer call.
func explicitFoldTranscript() *sessionstore.Session {
	return &sessionstore.Session{Messages: []provider.Message{
		{Role: provider.RoleSystem, Content: "sys"},
		{Role: provider.RoleUser, Content: "first completed turn"},
		{Role: provider.RoleAssistant, Content: strings.Repeat("work done ", 200)},
		{Role: provider.RoleUser, Content: "second completed turn"},
		{Role: provider.RoleAssistant, Content: strings.Repeat("more work ", 200)},
		{Role: provider.RoleUser, Content: "third completed turn"},
	}}
}

// foldCodeSink records the class each refused fold announced.
func foldCodeSink(codes *[]string) event.Sink {
	return event.FuncSink(func(e event.Event) {
		if e.Kind == event.CompactionDone && e.Compaction.Code != "" {
			*codes = append(*codes, e.Compaction.Code)
		}
	})
}

func explicitFoldAgent(sess *sessionstore.Session, sink event.Sink, t *testing.T) *Agent {
	t.Helper()
	return New(&fakeProvider{reply: "## Summary\n- work"}, tool.NewRegistry(), sess,
		Options{ArchiveDir: testenv.TempDir(t)}, sink)
}

func lastExplicitFoldAt(a *Agent) time.Time {
	a.sess.win.compactionMu.Lock()
	defer a.sess.win.compactionMu.Unlock()
	return a.sess.win.lastExplicitFold
}

// A model that learns to like the fold tool calls it every few minutes; each
// fold spends the prefix cache the next turn needs.
func TestExplicitCompressRefusesASecondFoldInsideTheGap(t *testing.T) {
	var codes []string
	a := explicitFoldAgent(explicitFoldTranscript(), foldCodeSink(&codes), t)

	first, err := a.CompressContext(context.Background(), tool.CompressRequest{Direction: "before", Anchor: "second completed turn"})
	if err != nil || first.Status != "ok" {
		t.Fatalf("first compress = %+v, %v", first, err)
	}
	second, err := a.CompressContext(context.Background(), tool.CompressRequest{Direction: "before", Anchor: "third completed turn"})
	if err != nil {
		t.Fatalf("second compress: %v", err)
	}
	if second.Status != "noop" || second.Reason == "" {
		t.Fatalf("second result = %+v, want a refusal that tells the model why", second)
	}
	if !slices.Contains(codes, string(NoopFoldTooSoon)) {
		t.Fatalf("refusal codes = %v, want %q", codes, NoopFoldTooSoon)
	}
}

// The gap is a rate limit, not a one-shot latch: past it the tool folds again.
func TestExplicitCompressRunsAgainOnceTheGapHasPassed(t *testing.T) {
	a := explicitFoldAgent(explicitFoldTranscript(), event.Discard, t)

	first, err := a.CompressContext(context.Background(), tool.CompressRequest{Direction: "before", Anchor: "second completed turn"})
	if err != nil || first.Status != "ok" {
		t.Fatalf("first compress = %+v, %v", first, err)
	}
	a.window().markExplicitFold(time.Now().Add(-minExplicitFoldInterval - time.Second))

	second, err := a.CompressContext(context.Background(), tool.CompressRequest{Direction: "before", Anchor: "third completed turn"})
	if err != nil || second.Status != "ok" {
		t.Fatalf("second compress = %+v, %v, want a fold past the gap", second, err)
	}
}

// A fold that would take a handful of tokens costs a summarizer call and the
// whole prefix cache; the tool is refused before either is spent, and the
// refusal leaves the gap unspent so the next real fold is not held back.
func TestExplicitCompressRefusesAFoldBelowTheEconomics(t *testing.T) {
	var codes []string
	sess := &sessionstore.Session{Messages: []provider.Message{
		{Role: provider.RoleSystem, Content: "sys"},
		{Role: provider.RoleUser, Content: "tiny"},
		{Role: provider.RoleUser, Content: "keep boundary"},
	}}
	a := explicitFoldAgent(sess, foldCodeSink(&codes), t)

	got, err := a.CompressContext(context.Background(), tool.CompressRequest{Direction: "before", Anchor: "keep boundary"})
	if err != nil {
		t.Fatalf("CompressContext: %v", err)
	}
	if got.Status != "noop" || got.Reason == "" {
		t.Fatalf("result = %+v, want a refusal that tells the model why", got)
	}
	if !slices.Contains(codes, string(NoopFoldBelowEconomics)) {
		t.Fatalf("refusal codes = %v, want %q", codes, NoopFoldBelowEconomics)
	}
	if len(a.sess.win.compactionState.Projection.Messages) != 0 {
		t.Fatal("a refused fold installed a projection")
	}
	if !lastExplicitFoldAt(a).IsZero() {
		t.Fatal("a refused fold spent the gap")
	}
}

// The guard belongs to the tool a model reaches for, not to folding: a
// threshold-driven fold has its own trigger and economics, and a fold by hand
// is a decision nobody re-litigates here.
func TestAutoAndManualFoldsAreNotHeldByTheExplicitFoldGuard(t *testing.T) {
	t.Run("auto", func(t *testing.T) {
		a := New(&fakeProvider{reply: "## Summary\n- work"}, tool.NewRegistry(), foldableSessionOverForce(40),
			Options{ContextWindow: 200_000, CompactRatio: 0.5, ArchiveDir: testenv.TempDir(t)}, event.Discard)
		spent := time.Now()
		a.window().markExplicitFold(spent)

		outcome, reason, err := a.window().compactToProjection(context.Background(), CompactionTriggerPressure, "",
			compactionScope{ignoreThreshold: true, ignoreEconomics: true}, false)
		if err != nil || outcome != CompactionInstalled {
			t.Fatalf("auto compaction = %v, %q, %v, want an installed fold inside the explicit gap", outcome, reason, err)
		}
		if lastExplicitFoldAt(a) != spent {
			t.Fatal("an auto fold spent the explicit gap")
		}
	})

	t.Run("manual", func(t *testing.T) {
		var codes []string
		sess := &sessionstore.Session{Messages: []provider.Message{
			{Role: provider.RoleSystem, Content: "sys"},
			{Role: provider.RoleUser, Content: "tiny"},
			{Role: provider.RoleUser, Content: "keep boundary"},
		}}
		a := explicitFoldAgent(sess, foldCodeSink(&codes), t)

		if err := a.SummarizeUpTo(context.Background(), 2); err == nil {
			t.Fatal("SummarizeUpTo succeeded on a range that folds to nothing smaller")
		}
		if slices.Contains(codes, string(NoopFoldBelowEconomics)) || slices.Contains(codes, string(NoopFoldTooSoon)) {
			t.Fatalf("a fold by hand was held by the tool guard: %v", codes)
		}
	})
}
