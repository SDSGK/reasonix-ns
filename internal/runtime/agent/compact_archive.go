package agent

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"reasonix/internal/contract/provider"
	"reasonix/internal/state/sessionstore"
	"reasonix/internal/state/store"
)

// A fold moves the earlier conversation into a file and leaves a pointer; the
// model that continues knows what it still needs, so it reads the archive
// itself instead of inheriting a digest.

// outputsDir is where content moved out of context is parked: beside the
// transcript when there is one, the archive the agent inherited otherwise, and
// failing both the scratch directory. read_file reaches all three.
func (a *contextWindow) outputsDir() string {
	if dir := store.SessionOutputsDir(a.sessionPath()); dir != "" {
		return dir
	}
	if root := strings.TrimSpace(a.archiveDir); root != "" {
		return filepath.Join(root, "outputs")
	}
	return sessionstore.ScratchOutputsDir()
}

// foldToArchive writes the fold verbatim and returns the pointer that stands
// in for it. The file is named by its content, so folding the same span twice
// finds the same file. Beside it goes an index: the record is complete but
// big, and the index says what is in it so a model can decide what to read.
func (a *contextWindow) foldToArchive(fold []provider.Message, instructions string) (foldSummary, error) {
	res := foldSummary{Mode: CompactionModeArchived, Spans: 1, FoldTokens: a.summaryInputTokens(fold)}
	body := renderTranscriptVerbatim(fold)
	if strings.TrimSpace(body) == "" {
		return res, fmt.Errorf("archive: nothing to archive")
	}
	sum := sha256.Sum256([]byte(body))
	digest := hex.EncodeToString(sum[:6])
	name := "fold-" + digest + ".md"
	var path string
	var werr error
	for _, dir := range []string{a.outputsDir(), sessionstore.ScratchOutputsDir()} {
		if dir == "" {
			continue
		}
		if werr = os.MkdirAll(dir, 0o755); werr == nil {
			path = filepath.Join(dir, name)
			if werr = os.WriteFile(path, []byte(body), 0o644); werr == nil {
				break
			}
		}
		path = ""
	}
	if path == "" {
		if werr == nil {
			werr = fmt.Errorf("nowhere to write")
		}
		return res, fmt.Errorf("archive: %w", werr)
	}
	// The index is named apart from the fold on purpose: the transcript beside
	// it is the one file a reader looks for, and a glob that counts folds
	// must not count the map to them.
	indexPath := a.writeArchiveIndex("index-"+digest+".md", a.buildArchiveIndex(fold).render(path), path)
	// The digest is what a continuation needs to go on; the archive is the
	// record behind it. A pointer alone sends the reader hunting through a
	// file that may hold tens of thousands of lines.
	summary := a.buildFoldDigest(fold)
	res.Text = archivePointer(path, indexPath, summary, len(fold), instructions)
	return res, nil
}

func archivePointer(path, indexPath string, digest foldDigest, n int, instructions string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "%d earlier message(s) were moved out of this conversation to free context. They were archived, not summarized: the record is complete and verbatim.\n\n", n)
	// The digest comes first and it comes complete: a reader that has it does
	// not need the archive to learn what the work was.
	if !digest.empty() {
		b.WriteString(digest.render())
		b.WriteString("\n")
	}
	if indexPath != "" {
		fmt.Fprintf(&b, "Index: %s\n", indexPath)
	}
	fmt.Fprintf(&b, "Archive: %s\n\n", path)
	// The wording here used to ask the reader to recover the goal and to say
	// what it would do next.
	b.WriteString("The summary above states what this conversation was, what was done, which files were touched and what is still open. Read the archive with read_file only when you need an exact quote, a specific line or something the summary does not cover; grep it for a name, path or keyword rather than reading it end to end. Do not re-derive the summary and do not announce that you have recovered context — go on with the work.")
	if focus := strings.TrimSpace(instructions); focus != "" {
		b.WriteString("\n\nWhat the user asked you to keep in focus: " + focus)
	}
	return b.String()
}
