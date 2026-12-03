package anthropic

import (
	"strings"

	"reasonix/internal/contract/provider"
)

// OutputBudget reports the mandatory max_tokens default used by this client.
func (c *client) OutputBudget() int { return c.defaultMaxTokens }

// SharesContextWindow is true only for the official DeepSeek endpoint mode.
func (c *client) SharesContextWindow() bool { return c.deepseek }

// resolveOutputBudget is the budget this client sends and the ceiling a
// request may not pass: the user's own value when they set one, the shared
// ceiling when they did not.
func resolveOutputBudget(configured int, officialDeepSeek bool, thinking, effort string) (int, provider.Ceiling) {
	budget := configured
	if budget <= 0 {
		// Messages requires max_tokens. 0 = automatic; negative also falls back
		// because the wire field is mandatory.
		reasoningOn := officialDeepSeek &&
			!strings.EqualFold(thinking, "disabled") &&
			!strings.EqualFold(effort, "disabled") &&
			!strings.EqualFold(effort, "off") &&
			!strings.EqualFold(effort, "none")
		if officialDeepSeek {
			budget = provider.AutoOutputBudget(reasoningOn, effort)
		} else {
			// Native Anthropic and unknown gateways: conservative ordinary default.
			budget = defaultMaxTokens
			if thinking == "adaptive" || thinking == "enabled" || effort == "enabled" {
				budget = provider.AutoOutputBudget(true, effort)
			}
		}
	}
	return budget, provider.NewCeiling(configured)
}

// requestBudget is the max_tokens this request carries: the client's own
// default when the request names none, bounded by the ceiling this endpoint
// declares. A rewrite may lower a budget freely but never raise it past the
// ceiling, so a plugin cannot widen the room a turn may take.
func (c *client) requestBudget(requested int) int {
	if requested <= 0 {
		requested = c.defaultMaxTokens
		if requested <= 0 {
			requested = defaultMaxTokens
		}
	}
	return c.outputCeiling.Clamp(requested)
}
