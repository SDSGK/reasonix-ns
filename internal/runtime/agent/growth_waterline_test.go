package agent

import (
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/tool"
)

// newAnchorAgentWithBudgets builds the same session as newAnchorAgent, with
// the fold's own bounds supplied.
func newAnchorAgentWithBudgets(t *testing.T, budgets CompactionBudgets) (*Agent, *summaryCounter) {
	t.Helper()
	prov := &summaryCounter{}
	a := New(prov, tool.NewRegistry(), anchorSession(t), Options{
		ContextWindow: anchorWindow, CompactRatio: 0.85, WorkspaceID: "ws", ModelRef: "m",
		ArchiveDir: testenv.TempDir(t), CompactionBudgets: budgets,
	}, event.Discard)
	return a, prov
}

// The growth waterline is what lets a fold run while the window still has
// room. The fold takes the oldest span, so running it earlier leaves more of
// the recent history in place — and it keeps the fold from arriving as one
// large discontinuity.
func TestGrowthWaterlineFoldsWhileTheWindowStillHasRoom(t *testing.T) {
	// Without the waterline the session sits below the capacity trigger and
	// nothing folds.
	plain, _ := newAnchorAgent(t)
	if got, trigger := plain.ContextUsedTokens(), plain.CompactTrigger(); got >= trigger {
		t.Fatalf("setup: %d must sit below the capacity trigger %d", got, trigger)
	}
	sendWithUsage(t, plain, nil)
	foldPass(t, plain)
	if archivedFolds(plain) != 0 {
		t.Fatalf("setup: a session below the capacity trigger folded")
	}

	// With it, the same session folds: the fold runs at the lower line.
	grown, _ := newAnchorAgentWithBudgets(t, CompactionBudgets{GrowthCompactRatio: 0.5})
	if trigger := grown.window().growthCompactTrigger(); trigger == 0 || trigger >= grown.CompactTrigger() {
		t.Fatalf("setup: the growth waterline %d must sit below the capacity trigger %d", trigger, grown.CompactTrigger())
	}
	sendWithUsage(t, grown, nil)
	foldPass(t, grown)
	if archivedFolds(grown) != 1 {
		t.Fatalf("folds = %d; the growth waterline did not let the fold run", archivedFolds(grown))
	}
}

// A session that never grows past the lower line is left alone: the
// waterline is a floor for folding, not a reason to fold early.
func TestGrowthWaterlineDoesNotFoldASessionBelowIt(t *testing.T) {
	a, _ := newAnchorAgentWithBudgets(t, CompactionBudgets{GrowthCompactRatio: 0.9})
	sendWithUsage(t, a, nil)
	foldPass(t, a)
	if archivedFolds(a) != 0 {
		t.Fatalf("folds = %d; a session below its waterline must not fold", archivedFolds(a))
	}
}
