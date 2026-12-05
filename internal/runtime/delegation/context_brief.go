package delegation

import (
	"strings"
	"unicode/utf8"
)

// The brief is the one channel a parent has into a child that cannot see the
// conversation: what the parent concluded, which files matter, what it ruled
// out, what "done" means. It carries no parent history and no parent prompt.

const (
	// maxBriefRunes bounds one brief, so a single spawn call cannot flood
	// a child's context.
	maxBriefRunes = 4000
	// briefOpen and briefClose mark the block as host-authored, so a child
	// can tell the parent's summary from its own task text.
	briefOpen  = `<parent-brief host-authored="true">`
	briefClose = `</parent-brief>`
	// briefCut marks a brief that was too long to fit.
	briefCut = "\n[truncated]"
)

// boundedBrief trims one brief and holds it to the budget. It is idempotent:
// a brief that already fits is returned unchanged, so bounding it twice
// (once for the batch, once for the child) costs nothing and changes nothing.
func boundedBrief(raw string) string {
	content := strings.TrimSpace(raw)
	if content == "" {
		return ""
	}
	room := maxBriefRunes - utf8.RuneCountInString(briefOpen) - utf8.RuneCountInString(briefClose) - 2 - utf8.RuneCountInString(briefCut)
	if utf8.RuneCountInString(content) <= room {
		return content
	}
	return truncateRunes(content, room-utf8.RuneCountInString(briefCut)) + briefCut
}

// briefBlock renders the brief as the block the child reads.
func briefBlock(raw string) string {
	content := boundedBrief(raw)
	if content == "" {
		return ""
	}
	return briefOpen + "\n" + content + "\n" + briefClose
}

// withBrief appends the brief to the child's system prompt. It goes last, so
// the prompt's leading bytes stay exactly what a child without a brief gets
// and the brief's position never moves.
func withBrief(system, brief string) string {
	block := briefBlock(brief)
	if block == "" {
		return system
	}
	if system == "" {
		return block
	}
	return system + "\n\n" + block
}
