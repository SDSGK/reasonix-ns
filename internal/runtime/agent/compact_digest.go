package agent

import (
	"fmt"
	"sort"
	"strings"

	"reasonix/internal/contract/provider"
	"reasonix/internal/safety/evidence"
)

// A fold that leaves behind only a pointer sends the next model hunting:
// it has to read the archive before it can know what the work was.

// foldDigest is what a folded span left behind, in the shape a reader needs.
type foldDigest struct {
	// Goal is what the conversation was for, in the person's own words.
	Goal string
	// Actions are what was done: the tools the assistant ran and the files it
	// changed.
	Actions []string
	// Files are the paths the folded calls touched.
	Files []string
	// Remaining is what the host's task list still holds open.
	Remaining []string
}

// Bounds on the digest. A digest that quotes everything is the archive again,
// and the archive is what the digest exists to keep out of the context.
const (
	digestGoalRunes    = 400
	digestActionRunes  = 200
	digestActionsMax   = 16
	digestFilesMax     = 40
	digestRemainingMax = 12
)

// buildFoldDigest reads a folded span for the knowledge a continuation needs.
// Everything it reports is read off the messages themselves: what a person
// asked, what was done, which paths the calls touched, and which tasks the
// host still holds open.
func (a *contextWindow) buildFoldDigest(fold []provider.Message) foldDigest {
	d := foldDigest{}
	calls := map[string]provider.ToolCall{}
	var actions []string
	seenAction := map[string]bool{}
	for _, m := range fold {
		switch m.Role {
		case provider.RoleUser:
			// The goal is the request that opened the work, not the last
			// thing said: a session that ended on "go on" still had an aim.
			// A host notice is not the person's aim and never sets it.
			if d.Goal == "" && !m.Derived {
				if text := strings.TrimSpace(m.Content); text != "" && !isHostNotice(text) && !isContinuation(text) {
					d.Goal = truncateRunes(text, digestGoalRunes)
				}
			}
		case provider.RoleAssistant:
			for _, c := range m.ToolCalls {
				calls[c.ID] = c
				if line := a.digestAction(c, calls); line != "" && !seenAction[line] {
					seenAction[line] = true
					actions = append(actions, line)
				}
			}
		}
	}
	d.Actions = actions
	if len(d.Actions) > digestActionsMax {
		// The latest actions are the ones a continuation needs; the oldest
		// are the ones the goal already covers.
		d.Actions = d.Actions[len(d.Actions)-digestActionsMax:]
	}
	d.Files = a.digestTouchedPaths(fold, calls)
	if len(d.Files) > digestFilesMax {
		d.Files = d.Files[:digestFilesMax]
	}
	d.Remaining = a.digestRemaining()
	return d
}

// digestAction describes one tool call in a line: what ran, and what it
// touched. It is read off the call's own arguments, so it says what happened
// rather than what the assistant said about it.
func (a *contextWindow) digestAction(c provider.ToolCall, calls map[string]provider.ToolCall) string {
	paths := a.indexTouchedPaths(c, calls)
	if len(paths) == 0 {
		return ""
	}
	return truncateRunes(c.Name+" → "+strings.Join(paths, ", "), digestActionRunes)
}

// digestTouchedPaths resolves what the folded calls touched, the same way the
// archive index does: from the call's own arguments, through the same stable
// proxy resolution.
func (a *contextWindow) digestTouchedPaths(fold []provider.Message, calls map[string]provider.ToolCall) []string {
	seen := map[string]bool{}
	var out []string
	for _, m := range fold {
		if m.Role != provider.RoleAssistant {
			continue
		}
		for _, c := range m.ToolCalls {
			for _, p := range a.indexTouchedPaths(c, calls) {
				if seen[p] {
					continue
				}
				seen[p] = true
				out = append(out, p)
			}
		}
	}
	sort.Strings(out)
	return out
}

// digestRemaining reads the host's task list for what is still open. A list
// with nothing incomplete owes the reader nothing.
func (a *contextWindow) digestRemaining() []string {
	if a == nil || a.sess == nil {
		return nil
	}
	a.sess.todoMu.Lock()
	todos := append([]evidence.TodoItem(nil), a.sess.todoState...)
	a.sess.todoMu.Unlock()
	var out []string
	for _, t := range evidence.IncompleteTodos(todos) {
		if len(out) >= digestRemainingMax {
			break
		}
		out = append(out, truncateRunes(strings.TrimSpace(t.Content)+" ("+t.Status+")", digestActionRunes))
	}
	return out
}

// isHostNotice reports whether a user message is the host talking to itself.
// The host's notices ride the user role; a goal the host wrote is not the
// person's aim.
func isHostNotice(text string) bool {
	for _, prefix := range []string{
		"Host task state.",
		"Background job updates since your last message:",
		"[Mid-turn notice",
		"Completed work so far",
	} {
		if strings.HasPrefix(text, prefix) {
			return true
		}
	}
	return false
}

// isContinuation reports whether a user message only asks for more of the
// same. It carries no aim of its own, so it cannot stand in for the goal.
func isContinuation(text string) bool {
	switch strings.ToLower(strings.TrimSpace(text)) {
	case "继续", "continue", "go on", "keep going", "carry on", "proceed", "next":
		return true
	}
	return false
}

// render writes the digest a model reads in place of the archive.
func (d foldDigest) render() string {
	var b strings.Builder
	b.WriteString("## What this conversation was\n")
	if d.Goal != "" {
		fmt.Fprintf(&b, "%s\n", d.Goal)
	} else {
		b.WriteString("(the request is in the archive)\n")
	}
	if len(d.Actions) > 0 {
		b.WriteString("\n## What was done\n")
		for _, line := range d.Actions {
			fmt.Fprintf(&b, "- %s\n", strings.ReplaceAll(line, "\n", " "))
		}
	}
	if len(d.Files) > 0 {
		b.WriteString("\n## Files touched\n")
		for _, p := range d.Files {
			fmt.Fprintf(&b, "- %s\n", p)
		}
	}
	if len(d.Remaining) > 0 {
		b.WriteString("\n## Still open\n")
		for _, line := range d.Remaining {
			fmt.Fprintf(&b, "- %s\n", line)
		}
	}
	return b.String()
}

// empty reports whether the digest carries no knowledge at all.
func (d foldDigest) empty() bool {
	return d.Goal == "" && len(d.Actions) == 0 && len(d.Files) == 0 && len(d.Remaining) == 0
}
