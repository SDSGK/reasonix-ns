package openai

import "reasonix/internal/contract/provider"

// OutputBudget reports the default total output budget sent by this client.
func (c *client) OutputBudget() int { return c.maxOutputTokens }

// SharesContextWindow is true only for the recognized DeepSeek protocol mode.
func (c *client) SharesContextWindow() bool { return c.deepseek }

// resolveOutputBudget is the budget this client sends and the ceiling a
// request may not pass: the user's own value when they set one, the shared
// ceiling when they did not.
func resolveOutputBudget(configured int, officialDeepSeek, minimax bool, thinkingType, effort string) (int, provider.Ceiling, bool) {
	// max_output_tokens=0 means automatic, not unlimited: the DeepSeek
	// protocol documents a ladder, and MiniMax takes the ceiling because its
	// thinking counts against the same budget.
	autoMaxOutput := configured == 0 && officialDeepSeek
	budget := configured
	if autoMaxOutput {
		reasoningOn := thinkingType != "disabled" && effort != "disabled" && effort != "off" && effort != "none"
		budget = provider.AutoOutputBudget(reasoningOn, effort)
	}
	if configured == 0 && minimax {
		budget = provider.MaxOutputTokensCeiling
	}
	return budget, provider.NewCeiling(configured), autoMaxOutput
}
