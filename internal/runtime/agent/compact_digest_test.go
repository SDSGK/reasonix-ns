package agent

import (
	"strings"
	"testing"

	"reasonix/internal/contract/provider"
	"reasonix/internal/safety/evidence"
)

// The digest is built by reading the folded messages: no model call, and no
// prompt of its own. That is what makes it free to keep in the context.
func TestTheDigestIsBuiltWithoutAModelCall(t *testing.T) {
	fold := []provider.Message{
		{Role: provider.RoleUser, Content: "ship the importer"},
		{Role: provider.RoleAssistant, ToolCalls: []provider.ToolCall{
			{ID: "c1", Name: "bash", Arguments: `{"command":"cat internal/parser/parser.go"}`},
		}},
	}
	a := &contextWindow{}
	digest := a.buildFoldDigest(fold)
	if digest.Goal != "ship the importer" {
		t.Errorf("goal = %q, want the request", digest.Goal)
	}
}

// A session that ends on "go on" still had an aim; the goal is the request
// that opened the work, not the last thing said.
func TestTheDigestTakesTheRequestNotTheLastWord(t *testing.T) {
	fold := []provider.Message{
		{Role: provider.RoleUser, Content: "ship the importer"},
		{Role: provider.RoleAssistant, Content: "working"},
		{Role: provider.RoleUser, Content: "继续"},
	}
	a := &contextWindow{}
	if got := a.buildFoldDigest(fold).Goal; got != "ship the importer" {
		t.Errorf("goal = %q, want the request that opened the work", got)
	}
}

// The host talks to itself through the user role. Its notices are not the
// person's aim and must not become the goal.
func TestTheDigestIgnoresHostNoticesAsTheGoal(t *testing.T) {
	fold := []provider.Message{
		{Role: provider.RoleUser, Content: "Host task state. This list is the host's, not a message you sent; cite these step ids in complete_step:"},
		{Role: provider.RoleUser, Content: "ship the importer"},
	}
	a := &contextWindow{}
	if got := a.buildFoldDigest(fold).Goal; got != "ship the importer" {
		t.Errorf("goal = %q, want the person's request", got)
	}
}

// What was done is read off the calls, not off the prose: a conclusion stated
// once deep in the fold stays in the archive, where recall can find it.
func TestTheDigestReadsActionsOffTheCallsNotTheProse(t *testing.T) {
	fold := []provider.Message{
		{Role: provider.RoleUser, Content: "ship the importer"},
		{Role: provider.RoleAssistant, Content: "the zlib checksum is pinned by firmware"},
	}
	a := &contextWindow{}
	digest := a.buildFoldDigest(fold)
	if strings.Contains(digest.render(), "zlib") {
		t.Errorf("the digest quotes the prose:\n%s", digest.render())
	}
}

// What is still open comes from the host's task list, so a continuation knows
// the work that is left without re-reading anything.
func TestTheDigestCarriesWhatIsStillOpen(t *testing.T) {
	a := &contextWindow{sess: &sessionRuntime{}}
	a.sess.todoMu.Lock()
	a.sess.todoState = []evidence.TodoItem{
		{Content: "write the importer", Status: "completed"},
		{Content: "test the importer", Status: "in_progress"},
	}
	a.sess.todoMu.Unlock()

	digest := a.buildFoldDigest(nil)
	if len(digest.Remaining) != 1 || !strings.Contains(digest.Remaining[0], "test the importer") {
		t.Errorf("remaining = %v, want the one open task", digest.Remaining)
	}
	if !strings.Contains(digest.render(), "in_progress") {
		t.Errorf("the digest does not say what state the task is in:\n%s", digest.render())
	}
}

// A digest that quotes everything is the archive again. The bounds are what
// keep it out of the context it was folded out of.
func TestTheDigestIsBounded(t *testing.T) {
	fold := []provider.Message{
		{Role: provider.RoleUser, Content: strings.Repeat("goal ", 500)},
	}
	for range 100 {
		fold = append(fold, provider.Message{
			Role: provider.RoleAssistant,
			ToolCalls: []provider.ToolCall{
				{ID: "c", Name: "bash", Arguments: `{"command":"cat internal/parser/parser.go"}`},
			},
		})
	}
	a := &contextWindow{}
	digest := a.buildFoldDigest(fold)
	if n := len(digest.Goal); n > digestGoalRunes+8 {
		t.Errorf("goal is %d runes, want at most %d", n, digestGoalRunes)
	}
	if n := len(digest.Actions); n > digestActionsMax {
		t.Errorf("actions = %d, want at most %d", n, digestActionsMax)
	}
}
