package doctor

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/provider"
	"reasonix/internal/state/sessionstore"
)

// Whether a fold eats the chain of thought is a number, not an impression, so
// the count and the size must survive a real transcript and a real projection
// sidecar rather than a hand-built report struct.
func TestCollectQualityReportsTheThinkingTheFoldsTookOutOfReach(t *testing.T) {
	path := filepath.Join(testenv.TempDir(t), "folded-session.jsonl")
	writeFile(t, path, strings.Join([]string{
		`{"role":"system","content":"system prompt"}`,
		`{"role":"user","content":"start"}`,
		`{"role":"assistant","reasoning_content":"THINK-A","tool_calls":[{"id":"c1","name":"compress","arguments":"{\"direction\":\"before\"}"}]}`,
		`{"role":"tool","tool_call_id":"c1","name":"compress","content":"folded"}`,
		`{"role":"assistant","reasoning_content":"THINK-B","tool_calls":[{"id":"c2","name":"compress","arguments":"{\"direction\":\"after\"}"}]}`,
		`{"role":"tool","tool_call_id":"c2","name":"compress","content":"folded"}`,
		`{"role":"assistant","reasoning_content":"THINK-C","content":"done"}`,
	}, "\n")+"\n")
	// The projection covers the first six messages; the last turn's thinking is
	// still in the model's context and must not count as folded.
	if err := sessionstore.SaveCompactionState(path, sessionstore.CompactionState{
		Projection: sessionstore.ContextProjection{
			Messages:     []provider.Message{{Role: provider.RoleUser, Content: "<compaction-summary>\nfolded"}},
			CoveredCount: 6,
		},
	}); err != nil {
		t.Fatal(err)
	}

	report, err := CollectQuality(QualityOptions{Version: "v-test", SessionRef: path})
	if err != nil {
		t.Fatalf("CollectQuality: %v", err)
	}
	if report.Transcript.CompressCalls != 2 {
		t.Errorf("compress calls = %d, want 2", report.Transcript.CompressCalls)
	}
	if want := len("THINK-A") + len("THINK-B") + len("THINK-C"); report.Transcript.ReasoningChars != want {
		t.Errorf("reasoning chars = %d, want %d", report.Transcript.ReasoningChars, want)
	}
	if want := len("THINK-A") + len("THINK-B"); report.Transcript.FoldedReasoningChars != want {
		t.Errorf("folded reasoning chars = %d, want %d", report.Transcript.FoldedReasoningChars, want)
	}
	if text := RenderQualityText(report); !strings.Contains(text, "folds: model_requested=2 folded_reasoning_chars=14") {
		t.Errorf("rendered report hides the folds:\n%s", text)
	}
}

// Zero has to be a reported zero: a reader cannot tell "never folded" from
// "this build does not say" when the field is absent.
func TestCollectQualityWithoutAFoldReportsZeroNotNothing(t *testing.T) {
	path := filepath.Join(testenv.TempDir(t), "plain-session.jsonl")
	writeFile(t, path, `{"role":"user","content":"hi"}`+"\n"+
		`{"role":"assistant","reasoning_content":"THINK","content":"done"}`+"\n")

	report, err := CollectQuality(QualityOptions{Version: "v-test", SessionRef: path})
	if err != nil {
		t.Fatalf("CollectQuality: %v", err)
	}
	if report.Transcript.CompressCalls != 0 || report.Transcript.FoldedReasoningChars != 0 {
		t.Fatalf("transcript = %+v, want no fold", report.Transcript)
	}
	data, err := json.Marshal(report)
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{`"compress_calls":0`, `"folded_reasoning_chars":0`, `"reasoning_chars":5`} {
		if !strings.Contains(string(data), field) {
			t.Errorf("quality JSON omits %s:\n%s", field, data)
		}
	}
}

// A sidecar outlives the transcript it was written against when a rewind
// shortens canonical history under a projection that still claims more.
func TestCollectQualityIgnoresAFoldWiderThanTheTranscript(t *testing.T) {
	path := filepath.Join(testenv.TempDir(t), "rewound-session.jsonl")
	writeFile(t, path, `{"role":"user","content":"hi"}`+"\n"+
		`{"role":"assistant","reasoning_content":"THINK","content":"done"}`+"\n")
	if err := sessionstore.SaveCompactionState(path, sessionstore.CompactionState{
		Projection: sessionstore.ContextProjection{CoveredCount: 99},
	}); err != nil {
		t.Fatal(err)
	}

	report, err := CollectQuality(QualityOptions{Version: "v-test", SessionRef: path})
	if err != nil {
		t.Fatalf("CollectQuality: %v", err)
	}
	if report.Transcript.FoldedReasoningChars != 0 {
		t.Fatalf("folded reasoning chars = %d, want 0 for a fold this transcript cannot back", report.Transcript.FoldedReasoningChars)
	}
}
