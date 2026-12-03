package openai

import (
	"reasonix/internal/contract/provider"
)

// buildMessages turns the conversation into the wire's messages. The reasoning
// replay is planned once for the whole request: a turn that replays more than
// the budget can hold is trimmed before it is built, because by then it is too
// large to be sent at all.
func (c *client) buildMessages(req provider.Request) []chatMessage {
	// Repair tool-call pairing before sending: an interrupted/resumed history can
	// carry an assistant tool_calls turn whose results never landed, which DeepSeek
	// rejects with a 400 ("must be followed by tool messages …").
	src := provider.SanitizeToolPairing(req.Messages)
	msgs := make([]chatMessage, 0, len(src))
	// Images returned by tool calls can't ride in the tool message itself — the
	// OpenAI API accepts only text content parts under role "tool" — so they are
	// carried by a synthetic user message injected after the turn's full run of
	// tool results, before the next non-tool message (splitting a tool-result
	// run would break the API's tool-call pairing validation).
	var pending toolMedia
	openCodeGo := provider.IsOpenCodeGoEndpoint(c.chatURL)
	flushToolImages := func() { msgs = pending.flush(msgs, c.visionDetail) }
	reasoningPlan := c.planReasoningReplay(src)
	for i, m := range src {
		if m.Role != provider.RoleTool {
			flushToolImages()
		}
		cm := chatMessage{
			Role:       string(m.Role),
			ToolCallID: m.ToolCallID,
		}
		if m.Role == provider.RoleTool && !openCodeGo {
			// Strict backends (MiMo) 400 a tool result without the key, even
			// empty (#4711); OpenCode Go 400s one that carries it.
			name := m.Name
			cm.Name = &name
		}
		cm.ReasoningContent = c.toolCallReasoning(m)
		if trimmed, ok := reasoningPlan[i]; ok {
			// The turn is over budget: its thinking is shortened or emptied.
			// The field stays present — a backend that requires the key on a
			// tool-call turn reads a missing key as a malformed turn.
			replay := trimmed
			cm.ReasoningContent = &replay
		}
		cm.ToolCalls = append(cm.ToolCalls, c.wireToolCalls(m.ToolCalls)...)
		switch {
		case c.vision && m.Role == provider.RoleUser && len(m.Images) > 0:
			cm.Content = imageContentParts(m.Content, m.Images, c.visionDetail)
		case m.Role != provider.RoleAssistant || len(cm.ToolCalls) == 0 || m.Content != "":
			cm.Content = m.Content
		}
		msgs = append(msgs, cm)
		if m.Role == provider.RoleTool {
			pending.add(m, c.vision)
		}
	}
	flushToolImages()
	return msgs
}

// wireToolCalls turns the calls a message carries into the wire's shape.
func (c *client) wireToolCalls(calls []provider.ToolCall) []chatToolCall {
	var out []chatToolCall
	for _, tc := range calls {
		wire := chatToolCall{ID: tc.ID, Type: "function"}
		wire.Function.Name = tc.Name
		wire.Function.Arguments = tc.Arguments
		if tc.ThoughtSignature != "" && usesGeminiThoughtSignatures(c.baseURL, c.model) {
			// Gemini's current OpenAI compatibility schema carries the opaque
			// signature beside the function payload; the legacy field stays
			// decode-only so older gateways remain readable.
			wire.ExtraContent = &chatToolCallExtraContent{}
			wire.ExtraContent.Google.ThoughtSignature = tc.ThoughtSignature
		}
		out = append(out, wire)
	}
	return out
}

// buildTools turns the request's tools into the wire's shape.
func (c *client) buildTools(req provider.Request) []chatTool {
	var tools []chatTool
	for _, t := range req.Tools {
		parameters := t.Parameters
		if len(parameters) == 0 {
			parameters = provider.CanonicalizeSchema(nil)
		}
		if c.draft202012Schemas {
			parameters = provider.NormalizeLegacyTupleItemsForDraft202012(parameters)
		}
		tools = append(tools, chatTool{
			Type:     "function",
			Function: chatFunction{Name: t.Name, Description: t.Description, Parameters: parameters},
		})
	}
	return tools
}

// requestMaxTokens answers how many tokens this request may ask for. Zero
// means the request left it open, so the client's own budget decides; a
// request may ask for more than the endpoint declares only when the user
// declared more, and the client's maximum is the ceiling otherwise.
func (c *client) requestMaxTokens(req provider.Request) int {
	maxOutputTokens := req.MaxTokens
	if maxOutputTokens == 0 {
		if c.autoMaxOutput && c.deepseek {
			// Re-resolve so per-request EffortOverride (high/max) can raise 32K→64K.
			effort := c.requestEffort(req)
			reasoningOn := c.thinkingType != "disabled" &&
				effort != "disabled" && effort != "off" && effort != "none"
			maxOutputTokens = provider.AutoOutputBudget(reasoningOn, effort)
		} else {
			maxOutputTokens = c.maxOutputTokens
		}
	}
	if maxOutputTokens < 0 {
		maxOutputTokens = 0
	}
	return c.outputCeiling.Clamp(maxOutputTokens)
}
