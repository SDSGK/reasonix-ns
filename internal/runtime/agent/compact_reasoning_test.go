package agent

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/state/sessionstore"
)

// The record is written to disk, so the bound is not about tokens: it stops one
// runaway turn from writing a file nothing can read back. A chain cut short
// still says the turn was thought through.
func TestTheRecordBoundsOneRunawayChainOfThought(t *testing.T) {
	chain := strings.Repeat("字", archiveReasoningRunes*2)
	body := renderTranscriptVerbatim([]provider.Message{
		{Role: provider.RoleAssistant, Content: "the answer", ReasoningContent: chain},
	})
	if !strings.Contains(body, "[assistant thinking]") {
		t.Fatalf("a bounded chain lost the heading that says it existed:\n%s", body)
	}
	if strings.Contains(body, chain) {
		t.Fatalf("the record kept an unbounded chain of thought")
	}
	kept := archivedReasoning(provider.Message{ReasoningContent: chain})
	if n := utf8.RuneCountInString(kept); n > archiveReasoningRunes+1 {
		t.Fatalf("kept %d runes, want at most %d", n, archiveReasoningRunes+1)
	}
	if !strings.HasSuffix(kept, "…") {
		t.Fatalf("a cut chain does not mark where it was cut: %q", kept[len(kept)-8:])
	}
}

// An empty heading reads as a record that lost the thinking, which is the very
// failure this record exists to prevent.
func TestTheRecordCarriesNoEmptyThinkingHeading(t *testing.T) {
	body := renderTranscriptVerbatim([]provider.Message{
		{Role: provider.RoleAssistant, Content: "the answer"},
		{Role: provider.RoleAssistant, Content: "tool turn", ToolCalls: []provider.ToolCall{{ID: "1", Name: "read_file", Arguments: "{}"}}},
	})
	if strings.Contains(body, "[assistant thinking]") {
		t.Fatalf("a turn without reasoning left a thinking heading:\n%s", body)
	}
}

// The index is the cheap read, so it has to say how much thinking the record
// holds: a reader that does not know cannot decide whether a grep is worth it.
func TestTheIndexSaysHowMuchThinkingTheRecordKeeps(t *testing.T) {
	fold := []provider.Message{
		{Role: provider.RoleUser, Content: "go"},
		{Role: provider.RoleAssistant, Content: "done", ReasoningContent: "weighing it"},
		{Role: provider.RoleAssistant, Content: "tool turn", ToolCalls: []provider.ToolCall{{ID: "1", Name: "read_file", Arguments: "{}"}}, ReasoningContent: "calling"},
		{Role: provider.RoleAssistant, Content: "no thinking here"},
	}
	text := (&contextWindow{}).buildArchiveIndex(fold).render("fold.md")
	if !strings.Contains(text, "## Thinking kept") {
		t.Fatalf("the index does not say the record keeps thinking:\n%s", text)
	}
	if !strings.Contains(text, "2 of 3 assistant turn(s)") {
		t.Fatalf("the index miscounts the turns that carry reasoning:\n%s", text)
	}
	if !strings.Contains(text, "(thinking: 11 chars)") {
		t.Fatalf("the index does not size the thinking beside the line it belongs to:\n%s", text)
	}
	if !strings.Contains(text, "[assistant thinking]") {
		t.Fatalf("the index does not name the heading a grep finds:\n%s", text)
	}
}

// A fold with no reasoning at all must not grow a section that says there is
// some.
func TestTheIndexSaysNothingAboutThinkingThatIsNotThere(t *testing.T) {
	fold := []provider.Message{
		{Role: provider.RoleUser, Content: "go"},
		{Role: provider.RoleAssistant, Content: "done"},
	}
	text := (&contextWindow{}).buildArchiveIndex(fold).render("fold.md")
	if strings.Contains(text, "Thinking kept") {
		t.Fatalf("the index claims thinking the record does not hold:\n%s", text)
	}
}

// A real fold is the boundary that matters: the file a later turn greps has to
// carry the heading, and the index beside it has to say the heading is there.
func TestAFoldWritesTheThinkingIntoTheFileALaterTurnGreps(t *testing.T) {
	dir := testenv.TempDir(t)
	sess := &sessionstore.Session{Messages: []provider.Message{
		{Role: provider.RoleSystem, Content: "sys"},
		{Role: provider.RoleUser, Content: "think it through"},
		{Role: provider.RoleAssistant, Content: strings.Repeat("the answer ", 200), ReasoningContent: "the reasoning that produced it"},
		{Role: provider.RoleUser, Content: "the last completed turn"},
	}}
	a := New(&fakeProvider{reply: "done"}, tool.NewRegistry(), sess, Options{ArchiveDir: dir}, event.Discard)

	got, err := a.CompressContext(context.Background(), tool.CompressRequest{Direction: "before", Anchor: "the last completed turn"})
	if err != nil {
		t.Fatalf("CompressContext: %v", err)
	}
	if got.Status != "ok" {
		t.Fatalf("result = %+v", got)
	}
	outputs := filepath.Join(dir, "outputs")
	record := readOneFile(t, filepath.Join(outputs, "fold-*.md"))
	if !strings.Contains(record, "[assistant thinking]") {
		t.Fatalf("the archived record has no thinking heading:\n%s", record)
	}
	if !strings.Contains(record, "the reasoning that produced it") {
		t.Fatalf("the archived record lost the reasoning:\n%s", record)
	}
	index := readOneFile(t, filepath.Join(outputs, "index-*.md"))
	if !strings.Contains(index, "## Thinking kept") {
		t.Fatalf("the index beside the record does not say the thinking is there:\n%s", index)
	}
}

func readOneFile(t *testing.T, pattern string) string {
	t.Helper()
	matches, err := filepath.Glob(pattern)
	if err != nil || len(matches) != 1 {
		t.Fatalf("files matching %s = %v (%v), want exactly one", pattern, matches, err)
	}
	data, err := os.ReadFile(matches[0])
	if err != nil {
		t.Fatalf("read %s: %v", matches[0], err)
	}
	return string(data)
}
