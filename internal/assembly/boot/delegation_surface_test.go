package boot

import (
	"testing"

	"reasonix/internal/contract/ablation"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/delegation"
)

// The sub-agent entry points ride the provider surface, so a model reaches
// them without a discovery round trip: a parallel plan that opens by guessing
// the shape spends the round trip it was meant to save.
func TestSubagentEntryPointsRideTheProviderSurface(t *testing.T) {
	reg := tool.NewRegistry()
	for _, x := range tool.Builtins() {
		reg.Add(x)
	}
	reg.Add(delegation.NewSpawner(nil))
	reg.Add(delegation.NewSubagentResultTool(nil, ""))
	applyUnifiedProviderToolSurface(reg, false, ablation.Set{}, nil)
	visible := map[string]bool{}
	for _, s := range reg.Schemas() {
		visible[s.Name] = true
	}
	for _, name := range delegationProviderTools {
		if !visible[name] {
			t.Errorf("%q is not provider-visible; a model has to guess its shape before it can use it", name)
		}
	}
}

// A session without a delegation runner registers neither, so the surface
// must not name a tool the session cannot call.
func TestSubagentEntryPointsStayHiddenWithoutADelegationRunner(t *testing.T) {
	reg := tool.NewRegistry()
	for _, x := range tool.Builtins() {
		reg.Add(x)
	}
	applyUnifiedProviderToolSurface(reg, false, ablation.Set{}, nil)
	for _, s := range reg.Schemas() {
		for _, name := range delegationProviderTools {
			if s.Name == name {
				t.Errorf("%q is provider-visible without a delegation runner", name)
			}
		}
	}
}
