package boot

import (
	"encoding/json"
	"sort"
	"testing"

	"reasonix/internal/base/tokencount"
	"reasonix/internal/contract/ablation"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/delegation"
)

// What a session is billed for before it does anything: the schemas the
// provider is actually shown. builtin's own budget guards the whole built-in
// set, and the two move independently — a tool promoted out of use_capability
// onto the core surface costs every session without touching that number.
//
// The 287 tokens above the earlier 3859 buy two things the model needs before
// it acts: bash's description names the three command shapes the host refuses
// (inline interpreter, a check beside a writing step, rm -rf's literal path),
// and read_subagent_result's schema carries wait_seconds, so waiting for a
// child is one call instead of a poll that burns a round every time.
const visibleSchemaTokenBudget = 4146

func TestProviderVisibleSchemaSurfaceStaysWithinBudget(t *testing.T) {
	// goalTurnsUnreachable=false is the larger surface: it keeps update_goal.
	// Guarding the smaller one would let the worst case grow unwatched.
	reg := tool.NewRegistry()
	for _, x := range tool.Builtins() {
		reg.Add(x)
	}
	// The sub-agent entry points are registered by boot rather than by the
	// builtin package, and they ride the provider surface as well. A budget
	// that cannot see them does not measure what a session actually pays.
	reg.Add(delegation.NewSpawner(nil))
	reg.Add(delegation.NewSubagentResultTool(nil, ""))
	applyUnifiedProviderToolSurface(reg, false, ablation.Set{}, nil)

	type row struct {
		name string
		tok  int
	}
	var rows []row
	total := 0
	for _, s := range reg.Schemas() {
		b, err := json.Marshal(s)
		if err != nil {
			t.Fatalf("%s: %v", s.Name, err)
		}
		n := tokencount.Text(string(b))
		rows = append(rows, row{s.Name, n})
		total += n
	}
	// An empty or unrestricted surface would pass any ceiling for the wrong reason.
	if len(rows) < 8 {
		t.Fatalf("only %d schemas are provider-visible; the surface is not being applied here", len(rows))
	}
	if len(rows) >= len(tool.Builtins())+len(delegationProviderTools) {
		t.Fatalf("every tool is provider-visible (%d of %d); the allow-list did not restrict anything",
			len(rows), len(tool.Builtins())+len(delegationProviderTools))
	}
	if total > visibleSchemaTokenBudget {
		sort.Slice(rows, func(i, j int) bool { return rows[i].tok > rows[j].tok })
		t.Errorf("provider-visible schemas are %d tokens, over the %d budget by %d.\n"+
			"Every session pays this in its prefix. Raise it only with a reason.\nLargest:", total, visibleSchemaTokenBudget, total-visibleSchemaTokenBudget)
		for i, x := range rows {
			if i >= 6 {
				break
			}
			t.Errorf("  %5d  %s", x.tok, x.name)
		}
	}
}
