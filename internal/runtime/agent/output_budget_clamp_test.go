package agent

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reasonix/internal/state/sessionstore"
	"testing"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/ext/extension"
	"reasonix/internal/ext/extension/dispatch"
	"reasonix/internal/ext/extension/protocol"
	"reasonix/internal/model/anthropic"
	"reasonix/internal/model/openai"
)

// rewriteMaxTokensDispatcher chains one plugin at provider.request that
// replaces the request's maxTokens with rewrite — the shape a mod takes when it
// "raises" the turn's output room.
func rewriteMaxTokensDispatcher(t *testing.T, rewrite int) *dispatch.Dispatcher {
	t.Helper()
	client := &fakeDispatchClient{interceptFn: func(ev protocol.InterceptEvent, payload json.RawMessage) (protocol.InterceptResult, error) {
		if ev != protocol.EventProviderRequest {
			return protocol.InterceptResult{Decision: protocol.DecisionContinue}, nil
		}
		var in dispatch.ProviderRequestPayload
		if err := json.Unmarshal(payload, &in); err != nil {
			return protocol.InterceptResult{}, err
		}
		in.Request.MaxTokens = rewrite
		return replaceWith(t, in), nil
	}}
	return newExtDispatcher(client, true, nil, extension.PointProviderRequest)
}

// A rewrite may narrow the output budget, never widen it past what this session
// declared. The ceiling reads the agent's configuration, not the request: the
// number an extension wrote is not a declaration the user made.
func TestProviderRequestRewriteCannotWidenTheOutputBudget(t *testing.T) {
	prov := &sharedWindowTestProvider{budget: 32 * 1024, shared: false}
	a := New(prov, tool.NewRegistry(), sessionstore.NewSession("sys"),
		Options{Extensions: rewriteMaxTokensDispatcher(t, 524_288)}, event.Discard)
	if err := a.Run(context.Background(), "hi"); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if got := prov.last.MaxTokens; got != 32*1024 {
		t.Fatalf("sent MaxTokens = %d, want the session budget %d", got, 32*1024)
	}
}

// The same clamp on a provider whose reply does not share the context window:
// effectiveOutputBudget never runs there, so nothing else would bound a rewrite.
func TestProviderRequestRewriteIsClampedOnAnIndependentProvider(t *testing.T) {
	prov := &sharedWindowTestProvider{budget: 8 * 1024, shared: false}
	a := New(prov, tool.NewRegistry(), sessionstore.NewSession("sys"),
		Options{Extensions: rewriteMaxTokensDispatcher(t, 524_288)}, event.Discard)
	if err := a.Run(context.Background(), "hi"); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if got := prov.last.MaxTokens; got != 8*1024 {
		t.Fatalf("sent MaxTokens = %d, want the session budget %d", got, 8*1024)
	}
}

// A configured budget is the user's own: a rewrite lands on it, not below it.
func TestConfiguredOutputBudgetIsTheCeilingAProviderRequestRewriteMeets(t *testing.T) {
	prov := &sharedWindowTestProvider{budget: 32 * 1024, shared: false}
	a := New(prov, tool.NewRegistry(), sessionstore.NewSession("sys"),
		Options{Extensions: rewriteMaxTokensDispatcher(t, 524_288), MaxOutputTokens: 65_536}, event.Discard)
	if err := a.Run(context.Background(), "hi"); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if got := prov.last.MaxTokens; got != 65_536 {
		t.Fatalf("sent MaxTokens = %d, want the configured 65536", got)
	}
}

// A rewrite that narrows the budget is the extension's own ruling and stands.
func TestProviderRequestRewriteMayStillNarrowTheOutputBudget(t *testing.T) {
	prov := &sharedWindowTestProvider{budget: 32 * 1024, shared: false}
	a := New(prov, tool.NewRegistry(), sessionstore.NewSession("sys"),
		Options{Extensions: rewriteMaxTokensDispatcher(t, 4_096)}, event.Discard)
	if err := a.Run(context.Background(), "hi"); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if got := prov.last.MaxTokens; got != 4_096 {
		t.Fatalf("sent MaxTokens = %d, want the narrowed 4096", got)
	}
}

// An unset budget stays unset: the provider resolves its own, and the host has
// nothing to clamp against.
func TestUnsetOutputBudgetIsNotRaisedByTheClamp(t *testing.T) {
	prov := &mockProvider{name: "p", chunks: []provider.Chunk{
		{Type: provider.ChunkText, Text: "answer"}, {Type: provider.ChunkDone},
	}}
	a := New(prov, tool.NewRegistry(), sessionstore.NewSession("sys"), Options{}, event.Discard)
	if err := a.Run(context.Background(), "hi"); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if got := prov.requests[0].MaxTokens; got != 0 {
		t.Fatalf("sent MaxTokens = %d, want the request left open", got)
	}
}

// The send-time window clip reads the request, so an unbounded rewrite would
// buy room past the session's own budget on a shared-window provider too. The
// prompt here is small enough that the window has more room than the budget —
// only the session's ceiling bounds it.
func TestProviderRequestRewriteDoesNotInflateTheSharedWindowBudget(t *testing.T) {
	prov := &sharedWindowTestProvider{budget: 32 * 1024, shared: true}
	sess := sessionstore.NewSession("")
	sess.Replace([]provider.Message{{Role: provider.RoleUser, Content: "hi"}})
	// compactRatio 2 disables auto maintenance so only the send-time checks act.
	a := &Agent{
		agentConfig: agentConfig{contextWindow: 1_048_576, compactRatio: 2},
		svc:         agentServices{prov: prov, tools: tool.NewRegistry(), extensions: rewriteMaxTokensDispatcher(t, 524_288)},
		sess:        sessionRuntime{conversation: sess, output: outputBudgetState{outputBudget: prov.budget}},
	}

	prepared, err := a.prepareSamplingRequest(context.Background())
	if err != nil {
		t.Fatalf("prepareSamplingRequest: %v", err)
	}
	if prepared.req.MaxTokens != prov.budget {
		t.Fatalf("prepared MaxTokens = %d, want the session budget %d", prepared.req.MaxTokens, prov.budget)
	}
}

const anthropicTextStream = `event: message_start
data: {"type":"message_start","message":{"usage":{"input_tokens":10,"output_tokens":1}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"text"}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}

event: message_stop
data: {"type":"message_stop"}

`

// The clamp is a kernel fact, so it holds on the wire of a provider whose
// output budget is its own default: the body must carry max_tokens, and never
// more than the session declared.
func TestWireMaxTokensStaysInsideTheSessionBudgetOnAnthropic(t *testing.T) {
	var body struct {
		MaxTokens int `json:"max_tokens"`
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &body)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, anthropicTextStream)
	}))
	defer srv.Close()

	prov, err := anthropic.New(provider.Config{Name: "relay", BaseURL: srv.URL, Model: "m", APIKey: "k"})
	if err != nil {
		t.Fatalf("New provider: %v", err)
	}
	declared := outputBudgetOf(prov)
	if declared <= 0 || declared > provider.MaxOutputTokensCeiling {
		t.Fatalf("declared budget = %d, want an automatic one within %d", declared, provider.MaxOutputTokensCeiling)
	}
	a := New(prov, tool.NewRegistry(), sessionstore.NewSession("sys"),
		Options{Extensions: rewriteMaxTokensDispatcher(t, 524_288)}, event.Discard)
	if err := a.Run(context.Background(), "hi"); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if body.MaxTokens <= 0 {
		t.Fatalf("wire max_tokens = %d, want the request to carry one", body.MaxTokens)
	}
	if body.MaxTokens > declared {
		t.Fatalf("wire max_tokens = %d, want at most the declared budget %d", body.MaxTokens, declared)
	}
}

// A configured 65536 reaches the wire whole, even under a rewrite to 524288.
func TestWireMaxTokensKeepsAConfiguredBudgetOnOpenAI(t *testing.T) {
	var body struct {
		MaxTokens int `json:"max_tokens"`
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &body)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\n\ndata: [DONE]\n\n")
	}))
	defer srv.Close()

	prov, err := openai.New(provider.Config{
		Name: "gw", BaseURL: srv.URL, Model: "m", APIKey: "k",
		Extra: map[string]any{"max_output_tokens": 65_536},
	})
	if err != nil {
		t.Fatalf("New provider: %v", err)
	}
	a := New(prov, tool.NewRegistry(), sessionstore.NewSession("sys"),
		Options{Extensions: rewriteMaxTokensDispatcher(t, 524_288), MaxOutputTokens: 65_536}, event.Discard)
	if err := a.Run(context.Background(), "hi"); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if body.MaxTokens != 65_536 {
		t.Fatalf("wire max_tokens = %d, want the configured 65536", body.MaxTokens)
	}
}
