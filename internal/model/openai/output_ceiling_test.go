package openai

import (
	"testing"

	"reasonix/internal/contract/provider"
)

// A blank max_output_tokens means automatic, and the automatic budget is
// bounded: MiniMax counts thinking against the same allowance and cannot turn
// it off, so it takes the ceiling rather than leaving the server to decide.
func TestUnsetBudgetIsBoundedAndSent(t *testing.T) {
	newClient := func(t *testing.T, baseURL, model string, maxOutputTokens int) *client {
		t.Helper()
		p, err := New(provider.Config{
			Name: "test", BaseURL: baseURL, Model: model,
			Extra: map[string]any{"max_output_tokens": maxOutputTokens},
		})
		if err != nil {
			t.Fatalf("New: %v", err)
		}
		return p.(*client)
	}

	minimax := newClient(t, "https://api.minimaxi.com/v1", "MiniMax-M3.1-Flash", 0)
	req := minimax.buildRequest(provider.Request{})
	if req.MaxTokens != provider.MaxOutputTokensCeiling {
		t.Fatalf("MiniMax unset budget = max_tokens %d, want the ceiling %d",
			req.MaxTokens, provider.MaxOutputTokensCeiling)
	}
	if req.MaxTokens != 128000 {
		t.Fatalf("MiniMax unset budget = %d, want 128000", req.MaxTokens)
	}

	// A request that asks for more than the endpoint declares is bounded.
	over := minimax.buildRequest(provider.Request{MaxTokens: 512000})
	if over.MaxTokens != provider.MaxOutputTokensCeiling {
		t.Fatalf("MiniMax over-budget request = max_tokens %d, want the ceiling %d",
			over.MaxTokens, provider.MaxOutputTokensCeiling)
	}

	// A configured value is the user's own: it is sent as written, and a
	// request may not pass it either.
	configured := newClient(t, "https://api.minimaxi.com/v1", "MiniMax-M3.1-Flash", 65536)
	if got := configured.buildRequest(provider.Request{}).MaxTokens; got != 65536 {
		t.Fatalf("MiniMax configured budget = %d, want 65536", got)
	}
	overConfigured := configured.buildRequest(provider.Request{MaxTokens: 512000})
	if overConfigured.MaxTokens != 65536 {
		t.Fatalf("MiniMax over-configured request = %d, want the configured 65536", overConfigured.MaxTokens)
	}

	// An endpoint that declares no budget sends none, as before.
	gateway := newClient(t, "https://gateway.example.com/v1", "some-model", 0)
	if got := gateway.buildRequest(provider.Request{}).MaxTokens; got != 0 {
		t.Fatalf("gateway unset budget = max_tokens %d, want it omitted", got)
	}
}
