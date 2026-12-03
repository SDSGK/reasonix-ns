package openai

import (
	"unicode/utf8"

	"reasonix/internal/contract/provider"
)

// minimaxReasoningReplayBudget is how much provider-issued reasoning
// rides back to MiniMax in one request, counted in bytes.
const minimaxReasoningReplayBudget = 128_000

// planReasoningReplay trims how much reasoning this request replays. It
// returns the replacement for each assistant turn's reasoning, keyed by
// its index in src; an absent entry means the turn is sent as it was.
func (c *client) planReasoningReplay(src []provider.Message) map[int]string {
	if !c.minimax {
		return nil
	}
	total := 0
	for _, m := range src {
		if m.Role == provider.RoleAssistant {
			total += len(m.ReasoningContent)
		}
	}
	if total <= minimaxReasoningReplayBudget {
		return nil
	}
	plan := map[int]string{}
	budget := minimaxReasoningReplayBudget
	for i := len(src) - 1; i >= 0; i-- {
		m := src[i]
		if m.Role != provider.RoleAssistant || m.ReasoningContent == "" {
			continue
		}
		switch {
		case budget <= 0:
			plan[i] = ""
		case len(m.ReasoningContent) <= budget:
			budget -= len(m.ReasoningContent)
		default:
			plan[i] = trimToRuneBoundary(m.ReasoningContent, budget)
			budget = 0
		}
	}
	return plan
}

// trimToRuneBoundary cuts s to at most max bytes without splitting a
// character, so the trimmed text is still valid UTF-8.
func trimToRuneBoundary(s string, max int) string {
	if len(s) <= max {
		return s
	}
	cut := max
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut]
}
