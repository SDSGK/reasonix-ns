package builtin

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/base/workspacefile"
	"reasonix/internal/contract/delivery"
)

func TestPresentFilesStatesTheWorkspaceRootAsItsPathBase(t *testing.T) {
	description := presentFiles{}.Description()
	if !strings.Contains(description, "relative to the workspace root") {
		t.Fatalf("description does not name the path base: %q", description)
	}
	schema := string(presentFiles{}.Schema())
	if !strings.Contains(schema, "relative to the workspace root") {
		t.Fatalf("schema does not name the path base: %q", schema)
	}
}

func TestPresentFilesResolvesAPathRelativeToTheWorkspaceRoot(t *testing.T) {
	root := testenv.TempDir(t)
	writeDeliveryFile(t, root, "src/components/App.vue", "<template/>")
	p := presentFiles{workDir: root}
	out, err := p.Execute(t.Context(), json.RawMessage(`{"files":[{"path":"src/components/App.vue","description":"App"}]}`))
	if err != nil {
		t.Fatalf("present = %v", err)
	}
	files := delivery.Decode(delivery.ToolName, delivery.Identity, false, out)
	if len(files) != 1 || files[0].Path != "src/components/App.vue" || files[0].Root != "" {
		t.Fatalf("files = %+v", files)
	}
}

func TestPresentFilesAcceptsABasenameThatNamesOneFile(t *testing.T) {
	root := testenv.TempDir(t)
	writeDeliveryFile(t, root, "src/components/App.vue", "<template/>")
	p := presentFiles{workDir: root}
	out, err := p.Execute(t.Context(), json.RawMessage(`{"files":[{"path":"App.vue"}]}`))
	if err != nil {
		t.Fatalf("present = %v", err)
	}
	files := delivery.Decode(delivery.ToolName, delivery.Identity, false, out)
	if len(files) != 1 || files[0].Path != "src/components/App.vue" {
		t.Fatalf("files = %+v", files)
	}
}

func TestPresentFilesAcceptsAPathWrittenRelativeToASubdirectory(t *testing.T) {
	root := testenv.TempDir(t)
	writeDeliveryFile(t, root, "src/components/App.vue", "<template/>")
	p := presentFiles{workDir: root}
	out, err := p.Execute(t.Context(), json.RawMessage(`{"files":[{"path":"components/App.vue"}]}`))
	if err != nil {
		t.Fatalf("present = %v", err)
	}
	files := delivery.Decode(delivery.ToolName, delivery.Identity, false, out)
	if len(files) != 1 || files[0].Path != "src/components/App.vue" {
		t.Fatalf("files = %+v", files)
	}
}

func TestPresentFilesNamesTheCandidatesWhenABasenameNamesSeveral(t *testing.T) {
	root := testenv.TempDir(t)
	writeDeliveryFile(t, root, "src/components/App.vue", "<template/>")
	writeDeliveryFile(t, root, "src/views/App.vue", "<template/>")
	p := presentFiles{workDir: root}
	out, err := p.Execute(t.Context(), json.RawMessage(`{"files":[{"path":"App.vue"}]}`))
	if err == nil || out != "" {
		t.Fatalf("ambiguous basename returned %q, %v", out, err)
	}
	var ambiguous *ambiguousDeliveryError
	if !errors.As(err, &ambiguous) {
		t.Fatalf("error = %v, want an ambiguous-path error", err)
	}
	if len(ambiguous.Candidates) != 2 || ambiguous.Count != 2 {
		t.Fatalf("candidates = %v (count %d)", ambiguous.Candidates, ambiguous.Count)
	}
	for _, want := range []string{"src/components/App.vue", "src/views/App.vue"} {
		if !strings.Contains(err.Error(), want) {
			t.Fatalf("error does not name %q: %v", want, err)
		}
	}
}

func TestPresentFilesNamesTheCandidatesWhenASubdirectoryPathNamesSeveral(t *testing.T) {
	root := testenv.TempDir(t)
	writeDeliveryFile(t, root, "src/components/App.vue", "<template/>")
	writeDeliveryFile(t, root, "web/components/App.vue", "<template/>")
	p := presentFiles{workDir: root}
	out, err := p.Execute(t.Context(), json.RawMessage(`{"files":[{"path":"components/App.vue"}]}`))
	if err == nil || out != "" {
		t.Fatalf("ambiguous subdirectory path returned %q, %v", out, err)
	}
	var ambiguous *ambiguousDeliveryError
	if !errors.As(err, &ambiguous) {
		t.Fatalf("error = %v, want an ambiguous-path error", err)
	}
	for _, want := range []string{"src/components/App.vue", "web/components/App.vue"} {
		if !slices.Contains(ambiguous.Candidates, want) {
			t.Fatalf("candidates %v do not name %q", ambiguous.Candidates, want)
		}
	}
}

func TestPresentFilesReportsAMissingPathWithoutCandidates(t *testing.T) {
	root := testenv.TempDir(t)
	writeDeliveryFile(t, root, "src/components/App.vue", "<template/>")
	p := presentFiles{workDir: root}
	out, err := p.Execute(t.Context(), json.RawMessage(`{"files":[{"path":"src/components/Missing.vue"}]}`))
	if err == nil || out != "" {
		t.Fatalf("missing path returned %q, %v", out, err)
	}
	var ambiguous *ambiguousDeliveryError
	if errors.As(err, &ambiguous) {
		t.Fatalf("a missing path reported candidates: %v", err)
	}
	if !errors.Is(err, workspacefile.ErrMissing) {
		t.Fatalf("error = %v, want the missing-file identity", err)
	}
}

func TestPresentFilesDoesNotMatchAnotherFileForAnAbsolutePath(t *testing.T) {
	root := testenv.TempDir(t)
	writeDeliveryFile(t, root, "src/components/App.vue", "<template/>")
	p := presentFiles{workDir: root}
	args, err := json.Marshal(map[string]any{"files": []map[string]string{{"path": filepath.Join(root, "gone", "App.vue")}}})
	if err != nil {
		t.Fatal(err)
	}
	out, err := p.Execute(t.Context(), args)
	if err == nil || out != "" {
		t.Fatalf("absolute path returned %q, %v", out, err)
	}
	if !errors.Is(err, workspacefile.ErrMissing) {
		t.Fatalf("error = %v, want the missing-file identity", err)
	}
}

func TestPresentFilesOpensAFileUnderAnAuthorizedFolder(t *testing.T) {
	root := testenv.TempDir(t)
	extra := testenv.TempDir(t)
	writeDeliveryFile(t, extra, "notes/plan.md", "# Plan")
	readable := realRoots([]string{extra})
	p := presentFiles{workDir: root, roots: []string{extra}, readRoots: readable}
	absolute, err := json.Marshal(map[string]any{"files": []map[string]string{{"path": filepath.Join(extra, "notes", "plan.md")}}})
	if err != nil {
		t.Fatal(err)
	}
	out, err := p.Execute(t.Context(), absolute)
	if err != nil {
		t.Fatalf("present = %v", err)
	}
	files := delivery.Decode(delivery.ToolName, delivery.Identity, false, out)
	if len(files) != 1 || files[0].Root != extra || files[0].Path != "notes/plan.md" {
		t.Fatalf("files = %+v", files)
	}
	// The card opens the file through the preview service, which reads the
	// delivered root the same way the tool did.
	preview := workspacefile.Service{Primary: root, Extra: []string{extra}}
	if _, err := preview.Info(t.Context(), workspacefile.Ref{Path: files[0].Path, Root: files[0].Root}); err != nil {
		t.Fatalf("preview of the delivered file = %v", err)
	}
}

func TestPresentFilesReadsAnAuthorizedFolderFromItsOwnRoot(t *testing.T) {
	root := testenv.TempDir(t)
	extra := testenv.TempDir(t)
	writeDeliveryFile(t, extra, "notes/plan.md", "# Plan")
	p := presentFiles{workDir: root, roots: []string{extra}, readRoots: realRoots([]string{extra})}
	ref, err := p.resolveDelivery(t.Context(), root, workspacefile.Ref{Path: "notes/plan.md", Root: extra}, false)
	if err != nil {
		t.Fatalf("resolve = %v", err)
	}
	if ref.Path != "notes/plan.md" || ref.Root != extra {
		t.Fatalf("ref = %+v", ref)
	}
}

func writeDeliveryFile(t *testing.T, dir, name, body string) {
	t.Helper()
	path := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
}
