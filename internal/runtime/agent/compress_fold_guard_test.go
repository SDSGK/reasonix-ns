package agent

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/state/sessionstore"
)

// A fold that carries the reasoning away leaves the model with the answer and
// none of the thinking behind it. The archive keeps the record, so a turn that
// was thought through can be read back.
func TestArchiveKeepsTheReasoningItFolded(t *testing.T) {
	dir := testenv.TempDir(t)
	sess := &sessionstore.Session{Messages: []provider.Message{
		{Role: provider.RoleSystem, Content: "sys"},
		{Role: provider.RoleUser, Content: "think it through"},
		{Role: provider.RoleAssistant, Content: strings.Repeat("the answer ", 200), ReasoningContent: "the reasoning that produced it"},
		{Role: provider.RoleUser, Content: "another completed turn"},
		{Role: provider.RoleAssistant, Content: strings.Repeat("more work ", 200), ReasoningContent: "more thinking"},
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
	entries, err := os.ReadDir(outputs)
	if err != nil {
		t.Fatalf("read archive dir: %v", err)
	}
	var body strings.Builder
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), "fold-") {
			data, err := os.ReadFile(filepath.Join(outputs, entry.Name()))
			if err != nil {
				t.Fatalf("read archive: %v", err)
			}
			body.Write(data)
		}
	}
	archive := body.String()
	if !strings.Contains(archive, "the reasoning that produced it") {
		t.Fatalf("archive does not carry the reasoning it folded:\n%s", archive)
	}
	if !strings.Contains(archive, "more thinking") {
		t.Fatalf("archive does not carry the second turn's reasoning:\n%s", archive)
	}
}

// The summary a fold sends to the model is a request like any other: the
// thinking goes into the archive, not into the summarizer's prompt.
func TestSummaryInputDoesNotCarryTheReasoning(t *testing.T) {
	msgs := []provider.Message{
		{Role: provider.RoleAssistant, Content: "the answer", ReasoningContent: "hidden thinking"},
	}
	if body := renderTranscript(msgs); strings.Contains(body, "hidden thinking") {
		t.Fatalf("summarizer input carries the reasoning:\n%s", body)
	}
	if body := renderTranscriptVerbatim(msgs); !strings.Contains(body, "hidden thinking") {
		t.Fatalf("the verbatim record does not carry the reasoning:\n%s", body)
	}
}

// A model that learns to like the fold tool calls it every few minutes; each
// fold spends the prefix cache the next turn needs.
func TestCompressRefusesASecondFoldWithinTheGap(t *testing.T) {
	sess := &sessionstore.Session{Messages: []provider.Message{
		{Role: provider.RoleSystem, Content: "sys"},
		{Role: provider.RoleUser, Content: "first completed turn"},
		{Role: provider.RoleAssistant, Content: strings.Repeat("work done ", 200)},
		{Role: provider.RoleUser, Content: "second completed turn"},
		{Role: provider.RoleAssistant, Content: strings.Repeat("more work ", 200)},
		{Role: provider.RoleUser, Content: "third completed turn"},
	}}
	a := New(&fakeProvider{reply: "done"}, tool.NewRegistry(), sess, Options{ArchiveDir: testenv.TempDir(t)}, event.Discard)

	first, err := a.CompressContext(context.Background(), tool.CompressRequest{Direction: "before", Anchor: "second completed turn"})
	if err != nil {
		t.Fatalf("first CompressContext: %v", err)
	}
	if first.Status != "ok" {
		t.Fatalf("first result = %+v", first)
	}

	second, err := a.CompressContext(context.Background(), tool.CompressRequest{Direction: "before", Anchor: "third completed turn"})
	if err != nil {
		t.Fatalf("second CompressContext: %v", err)
	}
	if second.Status != "noop" {
		t.Fatalf("second result = %+v, want a refusal inside the fold gap", second)
	}
	if !strings.Contains(second.Reason, "wait") {
		t.Fatalf("refusal does not say what to do: %q", second.Reason)
	}

	// Past the gap the tool works again.
	a.sess.win.compactionMu.Lock()
	a.sess.win.lastExplicitFold = time.Now().Add(-minExplicitFoldInterval - time.Second)
	a.sess.win.compactionMu.Unlock()
	third, err := a.CompressContext(context.Background(), tool.CompressRequest{Direction: "before", Anchor: "third completed turn"})
	if err != nil {
		t.Fatalf("third CompressContext: %v", err)
	}
	if third.Status != "ok" {
		t.Fatalf("third result = %+v, want the fold to run past the gap", third)
	}
}
