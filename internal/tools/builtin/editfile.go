package builtin

import (
	"context"
	"encoding/json"
	"fmt"

	"reasonix/internal/contract/tool"
	"reasonix/internal/state/sessiontemp"
)

func init() { tool.RegisterBuiltin(editFile{}) }

// editFile replaces an exact string in a file. roots confines the target to the
// workspace when non-empty (see writeFile); guard rejects Reasonix session-data
// targets (see SessionDataGuard); workDir, when non-empty, is the directory a
// relative path resolves against (see resolveIn).
type editFile struct {
	readPolicy editReadPolicy
	roots      []string
	guard      SessionDataGuard
	managed    ManagedConfigPaths
	// sessionTemp, when non-nil, adds the session's own temporary directory
	// to the writable surface — the same directory bash writes through $TMPDIR.
	sessionTemp *sessiontemp.Manager
	workDir     string
	overlay     FileOverlay
	views       *FileViews
}

func (editFile) Name() string { return "edit_file" }

func (editFile) Description() string {
	return "Replace one exact string in a file. old_string must match exactly once: no match or several matches fail, so include the surrounding lines to disambiguate (a whitespace-only difference may still match, and the result says so). For several changes in one file use multi_edit; to rewrite a file wholesale use write_file."
}

func (editFile) Schema() json.RawMessage {
	return json.RawMessage(`{"type":"object","properties":{"path":{"type":"string","description":"File path"},"old_string":{"type":"string","description":"Exact text to replace (must be unique in the file)"},"new_string":{"type":"string","description":"Replacement text (may be empty to delete)"}},"required":["path","old_string","new_string"]}`)
}

func (editFile) ReadOnly() bool { return false }

func (editFile) WritesNamedPaths() bool { return true }

func (e editFile) Execute(ctx context.Context, args json.RawMessage) (string, error) {
	var p struct {
		Path      string `json:"path"`
		OldString string `json:"old_string"`
		NewString string `json:"new_string"`
	}
	if err := json.Unmarshal(args, &p); err != nil {
		return "", fmt.Errorf("invalid args: %w", err)
	}
	if p.Path == "" {
		return "", fmt.Errorf("path is required")
	}
	if p.OldString == "" {
		return "", fmt.Errorf("old_string is required")
	}
	p.Path = resolveIn(e.workDir, resolveSessionTemp(e.sessionTemp, p.Path))
	if err := confineWrite(ctx, e.roots, e.guard, e.managed, e.sessionTemp, p.Path); err != nil {
		return "", err
	}

	src, err := e.readPolicy.source(ctx, e.overlay, p.Path)
	if err != nil {
		return "", fmt.Errorf("read %s: %w", p.Path, err)
	}

	applied := applyOldStringEdit(src.content, p.OldString, p.NewString, false)
	switch {
	case applied.applied == 1:
		// ok
	case applied.matches == 0:
		return "", oldStringNotFoundError(p.Path, p.OldString, src.content)
	default:
		return "", oldStringNotUniqueError(p.Path, p.OldString, src.content, applied.matches, false)
	}

	if err := src.write(ctx, e.overlay, p.Path, applied.updated); err != nil {
		return "", fmt.Errorf("write %s: %w", p.Path, err)
	}
	e.views.saw(p.Path, applied.updated)
	summary := fmt.Sprintf("edited %s", p.Path)
	if applied.fuzzy {
		summary += " (fuzzy match)"
	}
	return withActualPostWriteReceipts(summary, []editReplacementReceipt{applied.receipt}), nil
}
