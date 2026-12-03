package openai

import (
	"encoding/json"
	"strings"
	"testing"

	"reasonix/internal/contract/provider"
)

// A turn that fits the budget is sent exactly as it was: the reasoning rides
// back whole, because that is what MiniMax's chain of continuity is made of.
func TestReasoningReplayUnderBudgetIsUntouched(t *testing.T) {
	c := &client{model: "MiniMax-M3", minimax: true}
	msgs := []provider.Message{
		{Role: provider.RoleUser, Content: "start"},
		{Role: provider.RoleAssistant, ReasoningContent: strings.Repeat("a", 4000), ToolCalls: []provider.ToolCall{{ID: "c1", Name: "bash", Arguments: `{"command":"ls"}`}}},
		{Role: provider.RoleTool, ToolCallID: "c1", Name: "bash", Content: "files"},
		{Role: provider.RoleAssistant, ReasoningContent: strings.Repeat("b", 4000), ToolCalls: []provider.ToolCall{{ID: "c2", Name: "bash", Arguments: `{"command":"pwd"}`}}},
		{Role: provider.RoleTool, ToolCallID: "c2", Name: "bash", Content: "/tmp"},
	}
	req := c.buildRequest(provider.Request{Messages: msgs})
	if got := req.Messages[1].ReasoningContent; got == nil || len(*got) != 4000 {
		t.Fatalf("first turn reasoning = %v, want its 4000 characters", got)
	}
	if got := req.Messages[3].ReasoningContent; got == nil || len(*got) != 4000 {
		t.Fatalf("second turn reasoning = %v, want its 4000 characters", got)
	}
}

// A turn whose replay cannot fit is trimmed: the newest thinking is kept
// whole, because that is the one the current turn is reasoning from, and the
// budget runs out from the oldest end.
func TestReasoningReplayOverBudgetTrimsOldestFirst(t *testing.T) {
	c := &client{model: "MiniMax-M3", minimax: true}
	old := strings.Repeat("o", 100_000)
	middle := strings.Repeat("m", 100_000)
	newest := strings.Repeat("n", 100_000)
	msgs := []provider.Message{
		{Role: provider.RoleUser, Content: "start"},
		{Role: provider.RoleAssistant, ReasoningContent: old, ToolCalls: []provider.ToolCall{{ID: "c1", Name: "bash", Arguments: `{"command":"ls"}`}}},
		{Role: provider.RoleTool, ToolCallID: "c1", Name: "bash", Content: "files"},
		{Role: provider.RoleAssistant, ReasoningContent: middle, ToolCalls: []provider.ToolCall{{ID: "c2", Name: "bash", Arguments: `{"command":"pwd"}`}}},
		{Role: provider.RoleTool, ToolCallID: "c2", Name: "bash", Content: "/tmp"},
		{Role: provider.RoleAssistant, ReasoningContent: newest, ToolCalls: []provider.ToolCall{{ID: "c3", Name: "bash", Arguments: `{"command":"ls"}`}}},
		{Role: provider.RoleTool, ToolCallID: "c3", Name: "bash", Content: "files"},
	}
	req := c.buildRequest(provider.Request{Messages: msgs})
	if got := req.Messages[5].ReasoningContent; got == nil || *got != newest {
		t.Fatalf("newest turn reasoning = %v, want it kept whole", got)
	}
	// The budget is exhausted by the newest turn and what is left of it, so
	// the oldest turn carries nothing and the middle one carries the rest.
	if got := req.Messages[1].ReasoningContent; got == nil || len(*got) != 0 {
		t.Fatalf("oldest turn reasoning = %v, want it emptied", got)
	}
	if got := req.Messages[3].ReasoningContent; got == nil || len(*got) != minimaxReasoningReplayBudget-100_000 {
		t.Fatalf("middle turn reasoning = %v bytes, want the budget left after the newest turn", got)
	}
}

// The field stays on the wire even when its content is gone: a backend that
// requires the key on a tool-call turn reads a missing key as a malformed
// turn.
func TestTrimmedReasoningKeepsTheFieldPresent(t *testing.T) {
	c := &client{model: "MiniMax-M3", minimax: true}
	msgs := []provider.Message{
		{Role: provider.RoleUser, Content: "start"},
		{Role: provider.RoleAssistant, ReasoningContent: strings.Repeat("x", minimaxReasoningReplayBudget), ToolCalls: []provider.ToolCall{{ID: "c1", Name: "bash", Arguments: `{"command":"ls"}`}}},
		{Role: provider.RoleTool, ToolCallID: "c1", Name: "bash", Content: "files"},
	}
	req := c.buildRequest(provider.Request{Messages: msgs})
	body, err := json.Marshal(req.Messages)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	if !strings.Contains(string(body), "reasoning_content") {
		t.Errorf("the trimmed turn lost the field: %s", body)
	}
}

// The budget is MiniMax's own wire. A backend whose contract says the
// provider-issued reasoning must come back unchanged keeps every byte.
func TestReasoningReplayIsNotTrimmedForOtherProviders(t *testing.T) {
	msgs := []provider.Message{
		{Role: provider.RoleUser, Content: "start"},
		{Role: provider.RoleAssistant, ReasoningContent: strings.Repeat("x", minimaxReasoningReplayBudget*2), ToolCalls: []provider.ToolCall{{ID: "c1", Name: "bash", Arguments: `{"command":"ls"}`}}},
		{Role: provider.RoleTool, ToolCallID: "c1", Name: "bash", Content: "files"},
	}
	for _, tc := range []struct {
		name string
		c    *client
	}{
		{"zhipu", &client{model: "glm", zhipu: true}},
		{"kimi", &client{model: "kimi-k3", kimiK3: true}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := tc.c.buildRequest(provider.Request{Messages: msgs})
			got := req.Messages[1].ReasoningContent
			if got == nil || len(*got) != minimaxReasoningReplayBudget*2 {
				t.Fatalf("reasoning = %v, want it kept whole", got)
			}
		})
	}
}

// Trimming cuts text, and text cut mid-character is not text.
func TestTrimmedReasoningStaysValidUTF8(t *testing.T) {
	c := &client{model: "MiniMax-M3", minimax: true}
	// Each character is three bytes, so a byte budget lands inside one.
	thinking := strings.Repeat("思", minimaxReasoningReplayBudget)
	msgs := []provider.Message{
		{Role: provider.RoleUser, Content: "start"},
		{Role: provider.RoleAssistant, ReasoningContent: thinking, ToolCalls: []provider.ToolCall{{ID: "c1", Name: "bash", Arguments: `{"command":"ls"}`}}},
		{Role: provider.RoleTool, ToolCallID: "c1", Name: "bash", Content: "files"},
	}
	req := c.buildRequest(provider.Request{Messages: msgs})
	got := req.Messages[1].ReasoningContent
	if got == nil {
		t.Fatal("the turn lost its reasoning")
	}
	if !json.Valid([]byte(`"` + *got + `"`)) {
		t.Fatalf("the trimmed reasoning is not valid JSON text")
	}
	if strings.ContainsRune(*got, '�') {
		t.Fatalf("the trimmed reasoning was cut mid-character")
	}
}
