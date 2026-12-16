package agent

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/agent/testutil"
	"reasonix/internal/state/sessionstore"
)

// observedWriter both declares and resolves the path it writes, as the real
// write_file builtin does. It writes a genuinely different file so the net has
// something to report.
type observedWriter struct{ path string }

func (w *observedWriter) Name() string            { return "observed_write" }
func (w *observedWriter) Description() string     { return "" }
func (w *observedWriter) Schema() json.RawMessage { return json.RawMessage(`{"type":"object"}`) }
func (w *observedWriter) ReadOnly() bool          { return false }
func (w *observedWriter) DeclaredWritePaths(context.Context, json.RawMessage) ([]string, error) {
	return []string{w.path}, nil
}
func (w *observedWriter) WritePaths(json.RawMessage) ([]string, error) {
	return []string{w.path}, nil
}
func (w *observedWriter) Execute(context.Context, json.RawMessage) (string, error) {
	return "", os.WriteFile(w.path, []byte("written after dispatch\n"), 0o644)
}

var _ tool.WritePathDeclarer = (*observedWriter)(nil)
var _ tool.WritePathResolver = (*observedWriter)(nil)

// The change net must be observed AFTER the write, not at dispatch time. At
// dispatch the file still holds its old content, so the net stays empty and no
// frame is ever emitted — which is why the count above the composer never
// showed anything. This drives a real write through the whole turn loop.
func TestSessionChangesFrameIsEmittedAfterARealWrite(t *testing.T) {
	root := testenv.TempDir(t)
	path := filepath.Join(root, "note.txt")
	if err := os.WriteFile(path, []byte("before\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	reg := tool.NewRegistry()
	reg.Add(&observedWriter{path: path})
	mp := testutil.NewMock("m",
		testutil.Turn{ToolCalls: []provider.ToolCall{{ID: "w1", Name: "observed_write", Arguments: `{}`}}},
		testutil.Turn{Text: "done"},
	)
	sink := &recordSink{}
	a := New(mp, reg, sessionstore.NewSession("sys"), Options{WriteWorkspaceRoot: root}, sink)
	if err := a.Run(context.Background(), "write a note"); err != nil {
		t.Fatalf("Run: %v", err)
	}
	frames := sink.kinds(event.SessionChangesUpdated)
	if len(frames) == 0 {
		t.Fatal("no SessionChangesUpdated frame was emitted after a real write")
	}
	changes := frames[len(frames)-1].SessionChanges
	if changes == nil || changes.Added == 0 {
		t.Fatalf("frame has no added lines: %+v", changes)
	}
	if got := string(mustReadFile(t, path)); got != "written after dispatch\n" {
		t.Fatalf("file content = %q, want the writer's output", got)
	}
}

func mustReadFile(t *testing.T, path string) []byte {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return b
}
