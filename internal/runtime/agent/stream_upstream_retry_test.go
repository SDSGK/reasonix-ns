package agent

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/model/openai"
	"reasonix/internal/runtime/agent/testutil"
	"reasonix/internal/state/sessionstore"
)

// The provider reported an error inside a stream it had already answered 200
// to: the wire was fine, the far side failed. The attempt is replayed.
func TestInStreamUpstreamErrorIsRetried(t *testing.T) {
	upstream := &provider.StreamPayloadError{Provider: "m", Message: "M3.1-Flash: Internal server error. Please retry your request."}
	mp := testutil.NewMock("m",
		testutil.Turn{Text: "partial ", ChunkError: upstream},
		testutil.Turn{Text: "done"},
	)
	sink := &recordSink{}
	a := New(mp, echoRegistry(), sessionstore.NewSession(""), Options{}, sink)

	if err := a.Run(context.Background(), "go"); err != nil {
		t.Fatalf("Run should recover an in-stream upstream error, got %v", err)
	}
	if mp.CallCount() != 2 {
		t.Fatalf("provider calls = %d, want 2", mp.CallCount())
	}
	retries := sink.kinds(event.Retrying)
	if len(retries) != 1 {
		t.Fatalf("retry events = %d, want 1", len(retries))
	}
	retry := retries[0]
	if retry.RetryCause != provider.RetryCauseUpstreamError {
		t.Fatalf("retry cause = %q, want %q", retry.RetryCause, provider.RetryCauseUpstreamError)
	}
	if retry.RetryScope != event.RetryScopeStream || retry.RetryAttempt != 1 || retry.RetryMax != maxStreamRecoveries {
		t.Fatalf("retry = %+v, want attempt 1 of %d in the stream scope", retry, maxStreamRecoveries)
	}
	var discarded bool
	for _, e := range sink.kinds(event.StreamAttempt) {
		if e.StreamAttempt.Action == event.StreamAttemptDiscard {
			discarded = true
			if e.StreamAttempt.Reason != provider.StreamInterruptUpstreamError {
				t.Fatalf("discard reason = %q, want %q", e.StreamAttempt.Reason, provider.StreamInterruptUpstreamError)
			}
		}
	}
	if !discarded {
		t.Fatal("the failed attempt was never discarded")
	}
}

// An upstream status carried inside the stream is the same failure with a
// status attached: replayed, and the status reaches the frontend.
func TestInStreamUpstreamStatusIsRetried(t *testing.T) {
	upstream := &provider.APIError{Provider: "m", Status: 503, Body: "overloaded"}
	mp := testutil.NewMock("m",
		testutil.Turn{ChunkError: upstream},
		testutil.Turn{Text: "done"},
	)
	sink := &recordSink{}
	a := New(mp, echoRegistry(), sessionstore.NewSession(""), Options{}, sink)

	if err := a.Run(context.Background(), "go"); err != nil {
		t.Fatalf("Run should recover an in-stream upstream status, got %v", err)
	}
	retries := sink.kinds(event.Retrying)
	if len(retries) != 1 {
		t.Fatalf("retry events = %d, want 1", len(retries))
	}
	if retries[0].RetryCause != provider.RetryCauseUpstreamStatus || retries[0].RetryStatus != 503 {
		t.Fatalf("retry = %+v, want cause %q with status 503", retries[0], provider.RetryCauseUpstreamStatus)
	}
}

// A status the headers carried belongs to the connection layer's budget: the
// sampler does not stack a second one on top of it.
func TestHeaderStatusErrorIsLeftToTheConnectionLayer(t *testing.T) {
	mp := testutil.NewMock("m",
		testutil.Turn{StreamError: &provider.APIError{Provider: "m", Status: 503, Body: "overloaded"}},
		testutil.Turn{Text: "done"},
	)
	sink := &recordSink{}
	a := New(mp, echoRegistry(), sessionstore.NewSession(""), Options{}, sink)

	if err := a.Run(context.Background(), "go"); err == nil {
		t.Fatal("Run should fail when the provider's own call fails")
	}
	if retries := sink.kinds(event.Retrying); len(retries) != 0 {
		t.Fatalf("retry events = %+v, want none: the connection layer owns that budget", retries)
	}
	if mp.CallCount() != 1 {
		t.Fatalf("provider calls = %d, want 1", mp.CallCount())
	}
}

// A cut wire keeps the budget it always had: five recoveries, six attempts.
func TestTransportInterruptRetryBudgetIsUnchanged(t *testing.T) {
	cut := &provider.StreamInterruptedError{Err: errors.New("deepseek-flash: read stream: unexpected EOF")}
	turns := make([]testutil.Turn, 0, maxSamplingAttempts)
	for range maxSamplingAttempts {
		turns = append(turns, testutil.Turn{Text: "partial ", ChunkError: cut})
	}
	mp := testutil.NewMock("m", turns...)
	sink := &recordSink{}
	a := New(mp, echoRegistry(), sessionstore.NewSession(""), Options{}, sink)

	err := a.Run(context.Background(), "go")
	if err == nil {
		t.Fatal("Run should fail once the stream budget is spent")
	}
	if mp.CallCount() != maxSamplingAttempts {
		t.Fatalf("provider calls = %d, want %d", mp.CallCount(), maxSamplingAttempts)
	}
	retries := sink.kinds(event.Retrying)
	if len(retries) != maxStreamRecoveries {
		t.Fatalf("retry events = %d, want %d", len(retries), maxStreamRecoveries)
	}
	for _, retry := range retries {
		if retry.RetryCause != provider.RetryCauseConnectionClosed {
			t.Fatalf("retry cause = %q, want %q", retry.RetryCause, provider.RetryCauseConnectionClosed)
		}
		if retry.RetryScope != event.RetryScopeStream || retry.RetryMax != maxStreamRecoveries {
			t.Fatalf("retry = %+v, want scope=stream max=%d", retry, maxStreamRecoveries)
		}
	}
}

// The failure that ends the turn says how many attempts led to it.
func TestExhaustedUpstreamRetriesReportTheCount(t *testing.T) {
	upstream := &provider.StreamPayloadError{Provider: "m", Message: "M3.1-Flash: Internal server error. Please retry your request."}
	turns := make([]testutil.Turn, 0, maxSamplingAttempts)
	for range maxSamplingAttempts {
		turns = append(turns, testutil.Turn{Text: "partial ", ChunkError: upstream})
	}
	mp := testutil.NewMock("m", turns...)
	sink := &recordSink{}
	a := New(mp, echoRegistry(), sessionstore.NewSession(""), Options{}, sink)

	err := a.Run(context.Background(), "go")
	if err == nil {
		t.Fatal("Run should fail once the retry budget is spent")
	}
	if got := StreamRetries(err); got != maxStreamRecoveries {
		t.Fatalf("retries reported = %d, want %d", got, maxStreamRecoveries)
	}
	if !strings.Contains(err.Error(), "retried 5 times") {
		t.Fatalf("error = %q, want it to name the replays", err.Error())
	}
	if retries := sink.kinds(event.Retrying); len(retries) != maxStreamRecoveries {
		t.Fatalf("retry events = %d, want %d", len(retries), maxStreamRecoveries)
	}
	var interrupted *provider.StreamInterruptedError
	if errors.As(err, &interrupted) {
		t.Fatal("an upstream failure must not be reported as a transport cut")
	}
}

// The whole chain as it failed in the field: the gateway answers 200, streams
// a little, and then reports an error inside the stream.
func TestInStreamGatewayErrorIsRetriedEndToEnd(t *testing.T) {
	var reqs int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reqs++
		w.Header().Set("Content-Type", "text/event-stream")
		if reqs == 1 {
			_, _ = io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n"+
				"data: {\"error\":{\"message\":\"M3.1-Flash: Internal server error. Please retry your request.\",\"type\":\"server_error\"}}\n\n")
			return
		}
		_, _ = io.WriteString(w, "data: {\"choices\":[{\"delta\":{\"content\":\"hi there\"}}]}\n\ndata: [DONE]\n\n")
	}))
	defer srv.Close()

	prov, err := openai.New(provider.Config{Name: "minimax", BaseURL: srv.URL, Model: "M3.1-Flash", APIKey: "k"})
	if err != nil {
		t.Fatalf("New provider: %v", err)
	}
	sink := &recordSink{}
	a := New(prov, tool.NewRegistry(), sessionstore.NewSession(""), Options{}, sink)

	if err := a.Run(context.Background(), "hi"); err != nil {
		t.Fatalf("Run should recover an in-stream gateway error, got %v", err)
	}
	if reqs != 2 {
		t.Fatalf("http requests = %d, want 2", reqs)
	}
	retries := sink.kinds(event.Retrying)
	if len(retries) != 1 || retries[0].RetryCause != provider.RetryCauseUpstreamError {
		t.Fatalf("retry events = %+v, want one with cause %q", retries, provider.RetryCauseUpstreamError)
	}
	var answer strings.Builder
	for _, e := range sink.kinds(event.Text) {
		answer.WriteString(e.Text)
	}
	if !strings.Contains(answer.String(), "hi there") {
		t.Fatalf("streamed answer = %q, want it to contain %q", answer.String(), "hi there")
	}
}
