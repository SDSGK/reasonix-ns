package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/state/sessionstore"
)

// promptProvider answers a fixed number of tool rounds and then a final
// answer, reporting the prompt size the test hands it: the watch reads the
// provider's own count, so the size has to be given, not inferred.
type promptProvider struct {
	rounds int
	calls  int
	prompt func(round int) int
	// tool names the tool a round calls; empty means a read.
	tool func(round int) string
}

func (p *promptProvider) Name() string { return "prompt" }

func (p *promptProvider) Stream(context.Context, provider.Request) (<-chan provider.Chunk, error) {
	ch := make(chan provider.Chunk, 4)
	round := p.calls
	p.calls++
	if round >= p.rounds {
		ch <- provider.Chunk{Type: provider.ChunkText, Text: "done"}
		ch <- provider.Chunk{Type: provider.ChunkDone}
		close(ch)
		return ch, nil
	}
	name := "read_file"
	if p.tool != nil {
		name = p.tool(round)
	}
	ch <- provider.Chunk{Type: provider.ChunkToolCall, ToolCall: &provider.ToolCall{
		ID: fmt.Sprintf("call-%d", round), Name: name,
		Arguments: fmt.Sprintf(`{"path":"notes/n%02d.md"}`, round),
	}}
	ch <- provider.Chunk{Type: provider.ChunkUsage, Usage: &provider.Usage{
		PromptTokens: p.prompt(round), CompletionTokens: 10, TotalTokens: p.prompt(round) + 10,
	}}
	ch <- provider.Chunk{Type: provider.ChunkDone}
	close(ch)
	return ch, nil
}

// promptWatchAgent runs a read-only loop under a token backstop whose
// window is large enough that no fold interrupts the rounds.
func promptWatchAgent(t *testing.T, prov provider.Provider, watch ProgressWatch, window int) (*Agent, *recordSink) {
	t.Helper()
	sink := &recordSink{}
	reg := tool.NewRegistry()
	reg.Add(readProbe{})
	reg.Add(stubWrite{})
	a := New(prov, reg, sessionstore.NewSession("sys"), Options{
		ContextWindow: window,
		// A fold at the window would change the context the watch measures;
		// the backstop's own threshold is the boundary under test.
		CompactRatio:  1,
		ProgressWatch: watch,
		// The stub writer needs a path policy to run at all; without one the
		// call is refused and no round ever counts as an effect.
		CheckTargetAccess: func(context.Context, tool.Tool, json.RawMessage) error { return nil },
	}, sink)
	return a, sink
}

func tokenStalls(reports []event.ProgressWatch) []event.ProgressWatch {
	var out []event.ProgressWatch
	for _, r := range reports {
		if r.Stalled && r.Cause == event.ProgressWatchCauseTokens {
			out = append(out, r)
		}
	}
	return out
}

// A session whose context sits at a million tokens and stays there is not a
// runaway: every round re-sends what it already sent. The backstop counts the
// input the model was fed for the first time, so a stable context never
// reaches it — the run that used to pause after a handful of rounds.
func TestProgressWatchTokenBackstopCountsNewInputOnly(t *testing.T) {
	const rounds = 25
	const window = 1_048_576
	prov := &promptProvider{rounds: rounds, prompt: func(round int) int {
		return 1_000_000 + 1000*round
	}}
	a, sink := promptWatchAgent(t, prov, ProgressWatch{Rounds: 1000, TokenMultiple: 8, Pause: true}, window)

	err := a.Run(context.Background(), "keep working")
	if info, ok := InspectRunPause(err); ok {
		t.Fatalf("a stable %d-token context paused the run: %v (pause %+v)", window, err, info)
	}
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if stalls := tokenStalls(progressReports(sink)); len(stalls) > 0 {
		t.Fatalf("a stable context was reported as a token stall: %+v", stalls)
	}
}

// A run that keeps feeding the model new context and never does anything
// observable is the runaway the backstop exists for: the input it swallowed
// since the last progress is what crosses the limit.
func TestProgressWatchTokenBackstopStillFiresOnAStuckRun(t *testing.T) {
	const rounds = 12
	const window = 1_000_000
	prov := &promptProvider{rounds: rounds, prompt: func(round int) int {
		return 200_000 * (round + 1)
	}}
	a, sink := promptWatchAgent(t, prov, ProgressWatch{Rounds: 1000, TokenMultiple: 1, Pause: true}, window)

	err := a.Run(context.Background(), "keep working")
	info, ok := InspectRunPause(err)
	if !ok || info.Kind != PauseKindNoProgress {
		t.Fatalf("Run error = %v (pause %+v, %v), want a no_progress pause", err, info, ok)
	}
	stalls := tokenStalls(progressReports(sink))
	if len(stalls) == 0 {
		t.Fatalf("a stuck run was not reported as a token stall: %+v", progressReports(sink))
	}
	if stalls[0].TokenLimit != window {
		t.Fatalf("stall = %+v, want the limit at one window (%d)", stalls[0], window)
	}
	if stalls[0].PromptTokens < window {
		t.Fatalf("stall = %+v, want the new input counted past the limit", stalls[0])
	}
}

// The count starts again where the run last did something observable: what
// the model was fed before that point is history, not new input. Without the
// reset the count is everything the run has sent, which is what used to stop
// a run that was merely working.
func TestProgressWatchTokenBackstopResetsAtTheLastEffect(t *testing.T) {
	const rounds = 12
	const window = 1_000_000
	prov := &promptProvider{rounds: rounds, prompt: func(round int) int {
		return 100_000 * (round + 1)
	}, tool: func(round int) string {
		if round == 3 {
			return "write_file"
		}
		return "read_file"
	}}
	a, sink := promptWatchAgent(t, prov, ProgressWatch{Rounds: 1000, TokenMultiple: 1, Pause: true}, window)

	if err := a.Run(context.Background(), "keep working"); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if stalls := tokenStalls(progressReports(sink)); len(stalls) > 0 {
		t.Fatalf("a run that kept working after its last effect was reported as a token stall: %+v", stalls)
	}
}

// The limit is the user's setting: the same run with a wider backstop does
// not trip it.
func TestProgressWatchTokenBackstopFollowsTheConfiguredMultiple(t *testing.T) {
	const rounds = 12
	const window = 1_000_000
	prov := &promptProvider{rounds: rounds, prompt: func(round int) int {
		return 200_000 * (round + 1)
	}}
	a, sink := promptWatchAgent(t, prov, ProgressWatch{Rounds: 1000, TokenMultiple: 100}, window)

	if err := a.Run(context.Background(), "keep working"); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if stalls := tokenStalls(progressReports(sink)); len(stalls) > 0 {
		t.Fatalf("a 100x backstop tripped: %+v", stalls)
	}
}

// The wording has to say which count it is: the input added since the last
// progress, not the input the run has sent in total.
func TestProgressWatchWordingSaysNewInput(t *testing.T) {
	path := filepath.Join("..", "..", "..", "desktop", "frontend-next", "src", "i18n", "msg", "composer.ts")
	src, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"composer.paused_by_your_setting_input", "composer.about_n_the_context_window"} {
		line := ""
		for _, l := range strings.Split(string(src), "\n") {
			if strings.Contains(l, `"`+key+`"`) {
				line = l
				break
			}
		}
		if line == "" {
			t.Fatalf("%s is not in the composer catalogue", key)
		}
		if !strings.Contains(line, "新增") {
			t.Fatalf("%s does not say the input is new: %s", key, line)
		}
		if !strings.Contains(line, "new input") {
			t.Fatalf("%s does not say the input is new in English: %s", key, line)
		}
	}
}
