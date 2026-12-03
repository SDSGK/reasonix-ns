package usecap

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"

	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/ext/plugin"
	"reasonix/internal/runtime/capability"
)

type envelopeTarget struct{ name string }

func (t envelopeTarget) Name() string      { return t.name }
func (envelopeTarget) Description() string { return "" }
func (envelopeTarget) ReadOnly() bool      { return true }
func (envelopeTarget) Schema() json.RawMessage {
	return json.RawMessage(`{"type":"object","properties":{"path":{"type":"string"}},"required":["path"]}`)
}
func (envelopeTarget) Execute(context.Context, json.RawMessage) (string, error) {
	panic("preparation must not execute tools")
}

func TestPrepareProxyArgumentsUsesRegisteredTargetSchemas(t *testing.T) {
	reg := tool.NewRegistry()
	reg.Add(envelopeTarget{"read_file"})
	reg.Add(envelopeTarget{plugin.ModelToolName("docs", "read")})
	proxy := NewUseCapabilityTool(context.Background(), nil, nil, reg, capability.NewLedger(), &capability.Audit{}, func() capability.Catalog { return capability.Catalog{} })
	for _, id := range []string{"tool:read_file", "mcp-tool:docs/read"} {
		raw := json.RawMessage(`{"action":"call","capability_id":"` + id + `","arguments":{"arguments":{"path":"a"}}}`)
		got, changed := tool.PrepareArguments(proxy, raw)
		if !changed || string(proxy.TargetArgs(got)) != `{"path":"a"}` {
			t.Fatalf("%s: target envelope not normalized: %s", id, got)
		}
	}
	for _, raw := range []string{
		`{"action":"call","capability_id":"tool:read_file","arguments":{"path":"a"}}`,
		`{"action":"call","capability_id":"mcp-tool:missing/read","arguments":{"arguments":{"path":"a"}}}`,
		`{"action":"call","capability_id":"tool:read_file","arguments":{"arguments":{"path":"a"}},"action":"search"}`,
		`{"arguments":{"action":"call","capability_id":"tool:read_file","arguments":{"path":"a"}}}`,
	} {
		got, changed := tool.PrepareArguments(proxy, json.RawMessage(raw))
		if changed || string(got) != raw {
			t.Fatalf("legal, unknown, or ambiguous proxy call changed: %s", got)
		}
	}
}

type tasksTarget struct{}

func (tasksTarget) Name() string        { return "spawn_agents" }
func (tasksTarget) Description() string { return "" }
func (tasksTarget) ReadOnly() bool      { return false }
func (tasksTarget) Schema() json.RawMessage {
	return json.RawMessage(`{"type":"object","properties":{"tasks":{"type":"array","minItems":1,"maxItems":8,"items":` +
		`{"type":"object","properties":{"title":{"type":"string"},"task":{"type":"string"}},` +
		`"required":["title","task"]}}},"required":["tasks"]}`)
}
func (tasksTarget) Execute(context.Context, json.RawMessage) (string, error) {
	panic("preparation must not execute tools")
}

// A target reached through the proxy that wants a list and was handed a map
// of named entries gets the list it asked for, so the call runs instead of
// spending a round trip on the shape.
func TestPrepareProxyArgumentsReadsNamedEntriesAsTheListTheTargetDeclares(t *testing.T) {
	reg := tool.NewRegistry()
	reg.Add(tasksTarget{})
	proxy := NewUseCapabilityTool(context.Background(), nil, nil, reg, capability.NewLedger(), &capability.Audit{}, func() capability.Catalog { return capability.Catalog{} })
	raw := json.RawMessage(`{"action":"call","capability_id":"tool:spawn_agents","arguments":` +
		`{"tasks":{"second":{"title":"B","task":"second"},"first":{"title":"A","task":"first"}}}}`)
	got, reason, changed := tool.PrepareArgumentsWithReason(proxy, raw)
	if !changed {
		t.Fatalf("named entries were not read as the list the target declares: %s", got)
	}
	if reason != provider.ArgumentArrayCoerced {
		t.Fatalf("reason = %q, want %q", reason, provider.ArgumentArrayCoerced)
	}
	const want = `{"tasks":[{"title":"A","task":"first"},{"title":"B","task":"second"}]}`
	var gotTasks, wantTasks any
	if err := json.Unmarshal(proxy.TargetArgs(got), &gotTasks); err != nil {
		t.Fatalf("target arguments are not JSON: %v", err)
	}
	if err := json.Unmarshal([]byte(want), &wantTasks); err != nil {
		t.Fatalf("want is not JSON: %v", err)
	}
	if !reflect.DeepEqual(gotTasks, wantTasks) {
		t.Fatalf("target arguments = %s, want %s", proxy.TargetArgs(got), want)
	}
	// The arguments the target will run against satisfy its own schema.
	if contract, ok := ReadArgumentContract(tasksTarget{}.Schema(), proxy.TargetArgs(got)); !ok || contract.Broken() {
		t.Fatalf("the prepared arguments break the target's schema: %+v", contract)
	}
}
