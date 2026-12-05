package agent

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/state/sessionstore"
)

// An archive holds the fold verbatim, so it is complete but big. The index is
// the map to it: how much there is, what was said, what was touched. A model
// that only needs the shape of the past reads the index and leaves the
// archive alone; one that needs the words reads them, a window at a time.
type archiveIndex struct {
	Messages   int
	Users      int
	Assistants int
	Tools      int
	// ThinkingTurns and ThinkingChars size the reasoning the record keeps, so a
	// reader can tell a grep for [assistant thinking] is worth the call.
	ThinkingTurns int
	ThinkingChars int
	From          time.Time
	To            time.Time
	Said          []string
	ToolNames     []string
	Paths         []string
}

// indexSaidLimit bounds what the index quotes. An index that quotes
// everything is the archive again, and the archive is what the index exists to
// keep out of the context.
const indexSaidLimit = 40

// indexSaidRunes bounds one quoted line.
const indexSaidRunes = 160

// truncateRunes shortens a line to n runes, cutting on a rune boundary so the
// index never ends mid-character.
func truncateRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	runes := []rune(s)
	return string(runes[:n]) + "…"
}

// buildArchiveIndex reads a fold for its shape. The tool names come from the
// calls the model made and the paths from what those calls declared, so the
// index names the same files the session touched rather than guessing from
// argument text.
func (a *contextWindow) buildArchiveIndex(fold []provider.Message) archiveIndex {
	idx := archiveIndex{Messages: len(fold)}
	tools := map[string]bool{}
	paths := map[string]bool{}
	calls := map[string]provider.ToolCall{}
	for _, m := range fold {
		switch m.Role {
		case provider.RoleUser:
			idx.Users++
		case provider.RoleAssistant:
			idx.Assistants++
			reasoning := archivedReasoning(m)
			if reasoning != "" {
				idx.ThinkingTurns++
				idx.ThinkingChars += utf8.RuneCountInString(reasoning)
			}
			if text := strings.TrimSpace(m.Content); text != "" {
				line := truncateRunes(text, indexSaidRunes)
				if reasoning != "" {
					line += fmt.Sprintf(" (thinking: %d chars)", utf8.RuneCountInString(reasoning))
				}
				idx.Said = append(idx.Said, line)
			}
			for _, c := range m.ToolCalls {
				calls[c.ID] = c
				tools[c.Name] = true
			}
		case provider.RoleTool:
			idx.Tools++
		}
		if m.CreatedAt != 0 {
			at := time.UnixMilli(m.CreatedAt)
			if idx.From.IsZero() || at.Before(idx.From) {
				idx.From = at
			}
			if at.After(idx.To) {
				idx.To = at
			}
		}
	}
	if len(idx.Said) > indexSaidLimit {
		idx.Said = idx.Said[:indexSaidLimit]
	}
	for name := range tools {
		idx.ToolNames = append(idx.ToolNames, name)
	}
	sort.Strings(idx.ToolNames)
	for _, m := range fold {
		if m.Role != provider.RoleAssistant {
			continue
		}
		for _, c := range m.ToolCalls {
			for _, p := range a.indexTouchedPaths(c, calls) {
				paths[p] = true
			}
		}
	}
	for p := range paths {
		idx.Paths = append(idx.Paths, p)
	}
	sort.Strings(idx.Paths)
	return idx
}

// indexTouchedPaths resolves what a call touched. A call through a stable proxy
// resolves against the target the host recorded for it, with the arguments
// the proxy forwarded — the same reading the replay path uses.
func (a *contextWindow) indexTouchedPaths(c provider.ToolCall, calls map[string]provider.ToolCall) []string {
	if a == nil || a.svc == nil || a.svc.tools == nil {
		return nil
	}
	t, ok := a.svc.tools.Get(c.Name)
	if !ok {
		return nil
	}
	args := json.RawMessage(c.Arguments)
	if reader, proxy := t.(tool.TargetArgsReader); proxy {
		target, found := a.svc.tools.Get(c.ResolvedName)
		if c.ResolvedName == "" || !found {
			return nil
		}
		t, args = target, reader.TargetArgs(args)
	}
	return touchedPaths(t, args)
}

// render writes the index a model reads before it reads the archive.
func (i archiveIndex) render(archivePath string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# Archive index\n\n")
	fmt.Fprintf(&b, "%d message(s): %d user, %d assistant, %d tool result", i.Messages, i.Users, i.Assistants, i.Tools)
	if !i.From.IsZero() {
		fmt.Fprintf(&b, " · %s to %s", i.From.Format("2006-01-02 15:04"), i.To.Format("2006-01-02 15:04"))
	}
	b.WriteString("\n")
	if len(i.Said) > 0 {
		b.WriteString("\n## What was said\n")
		for _, line := range i.Said {
			fmt.Fprintf(&b, "- %s\n", strings.ReplaceAll(line, "\n", " "))
		}
	}
	if i.ThinkingTurns > 0 {
		fmt.Fprintf(&b, "\n## Thinking kept\n%d of %d assistant turn(s) carry their reasoning, %d chars in all, each under an [assistant thinking] heading in the record.\n", i.ThinkingTurns, i.Assistants, i.ThinkingChars)
	}
	if len(i.ToolNames) > 0 {
		fmt.Fprintf(&b, "\n## Tools used\n%s\n", strings.Join(i.ToolNames, ", "))
	}
	if len(i.Paths) > 0 {
		fmt.Fprintf(&b, "\n## Files touched\n%s\n", strings.Join(i.Paths, ", "))
	}
	b.WriteString("\nThis is the index, not the record. The record is verbatim and complete at\n")
	fmt.Fprintf(&b, "%s\n", archivePath)
	b.WriteString("Read it with read_file using offset/limit, or grep it for a name, path or keyword.\n")
	return b.String()
}

// writeArchiveIndex writes the index beside the archive and returns its path.
// An index that cannot be written is not a reason to fail the fold: the
// archive itself is what the session needs, and the pointer names it either
// way.
func (a *contextWindow) writeArchiveIndex(name, body, archivePath string) string {
	for _, dir := range []string{a.outputsDir(), sessionstore.ScratchOutputsDir()} {
		if dir == "" {
			continue
		}
		if err := os.MkdirAll(dir, 0o755); err != nil {
			continue
		}
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(body), 0o644); err == nil {
			return path
		}
	}
	return ""
}
