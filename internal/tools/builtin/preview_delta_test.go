package builtin

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/tool"
)

// The card says "+N/−M" without opening the diff, so every writer's preview
// has to carry the line counts and say whether the file changed at all.
func TestPreviewCountsChangedLines(t *testing.T) {
	dir := testenv.TempDir(t)

	// write_file creating a file: every written line is added, none removed.
	created := filepath.Join(dir, "new.txt")
	c, err := writeFile{}.Preview(context.Background(), argsJSON(t, map[string]any{
		"path": created, "content": "one\ntwo\nthree\n",
	}))
	if err != nil {
		t.Fatalf("write_file preview: %v", err)
	}
	if c.Added != 3 || c.Removed != 0 {
		t.Fatalf("write_file create = +%d/-%d, want +3/-0", c.Added, c.Removed)
	}
	if !c.Changed {
		t.Error("write_file create should say it changed the file")
	}

	// edit_file replacing one line: one line out, one line in.
	edited := filepath.Join(dir, "edit.txt")
	os.WriteFile(edited, []byte("one\ntwo\nthree\n"), 0o644)
	c, err = editFile{}.Preview(context.Background(), argsJSON(t, map[string]any{
		"path": edited, "old_string": "two", "new_string": "TWO",
	}))
	if err != nil {
		t.Fatalf("edit_file preview: %v", err)
	}
	if c.Added != 1 || c.Removed != 1 {
		t.Fatalf("edit_file = +%d/-%d, want +1/-1", c.Added, c.Removed)
	}
	if !c.Changed {
		t.Error("edit_file should say it changed the file")
	}

	// multi_edit: two single-line edits, two lines out and two in.
	multi := filepath.Join(dir, "multi.txt")
	os.WriteFile(multi, []byte("one\ntwo\nthree\n"), 0o644)
	c, err = multiEdit{}.Preview(context.Background(), argsJSON(t, map[string]any{
		"path": multi, "edits": []map[string]any{
			{"old_string": "one", "new_string": "1"},
			{"old_string": "three", "new_string": "3"},
		},
	}))
	if err != nil {
		t.Fatalf("multi_edit preview: %v", err)
	}
	if c.Added != 2 || c.Removed != 2 {
		t.Fatalf("multi_edit = +%d/-%d, want +2/-2", c.Added, c.Removed)
	}

	// delete_range: the three lines in the range go, nothing comes back.
	ranged := filepath.Join(dir, "range.txt")
	os.WriteFile(ranged, []byte("keep\ndrop1\ndrop2\ndrop3\nkeep2\n"), 0o644)
	c, err = deleteRange{}.Preview(context.Background(), argsJSON(t, map[string]any{
		"path": ranged, "start_anchor": "drop1", "end_anchor": "drop3",
	}))
	if err != nil {
		t.Fatalf("delete_range preview: %v", err)
	}
	if c.Added != 0 || c.Removed != 3 {
		t.Fatalf("delete_range = +%d/-%d, want +0/-3", c.Added, c.Removed)
	}

	// delete_symbol: the symbol's lines go, nothing comes back.
	goFile := filepath.Join(dir, "example.go")
	os.WriteFile(goFile, []byte("package main\n\nfunc main() {}\n\nfunc helper() {\n\tprintln(1)\n}\n"), 0o644)
	c, err = deleteSymbol{}.Preview(context.Background(), argsJSON(t, map[string]any{
		"path": goFile, "name": "helper",
	}))
	if err != nil {
		t.Fatalf("delete_symbol preview: %v", err)
	}
	if c.Added != 0 || c.Removed != 3 {
		t.Fatalf("delete_symbol = +%d/-%d, want +0/-3", c.Added, c.Removed)
	}

	// notebook_edit: the cell's source is rewritten, so lines are added and removed.
	nb := writeNotebook(t)
	c, err = notebookEdit{}.Preview(context.Background(), argsJSON(t, map[string]any{
		"path": nb, "cell_number": 1, "new_source": "print(99)\n",
	}))
	if err != nil {
		t.Fatalf("notebook_edit preview: %v", err)
	}
	if c.Added+c.Removed == 0 {
		t.Fatalf("notebook_edit should count the rewritten cell, got %+v", c)
	}
	if !c.Changed {
		t.Error("notebook_edit should say it changed the file")
	}
}

// A write that leaves the file byte-identical is not a change: the tallies are
// zero and the reader must not be shown a delta that never happened.
func TestPreviewOfAnUnchangedFileIsNotAChange(t *testing.T) {
	f := filepath.Join(testenv.TempDir(t), "same.txt")
	os.WriteFile(f, []byte("one\ntwo\n"), 0o644)
	c, err := writeFile{}.Preview(context.Background(), argsJSON(t, map[string]any{
		"path": f, "content": "one\ntwo\n",
	}))
	if err != nil {
		t.Fatalf("write_file preview: %v", err)
	}
	if c.Changed {
		t.Error("rewriting the same bytes is not a change")
	}
	if c.Added != 0 || c.Removed != 0 {
		t.Errorf("an unchanged file should carry no counts, got +%d/-%d", c.Added, c.Removed)
	}
	if c.Diff != "" {
		t.Errorf("an unchanged file should carry no diff, got %q", c.Diff)
	}
}

// A shell command can rewrite a file in ways the host never sees line by line,
// so it has no preview to count: the card must not invent a number for it.
func TestShellHasNoPreviewedLineCount(t *testing.T) {
	if _, ok := tool.Tool(bash{}).(tool.Previewer); ok {
		t.Error("bash must not preview a change: a shell edit has no line count to give")
	}
}
