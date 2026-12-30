package serve

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestDrainGateRefusesRequestsOnceClosing(t *testing.T) {
	var calls atomic.Int32
	guarded, closeGate := drainGate(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	w := httptest.NewRecorder()
	guarded.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/console/inspect", nil))
	if w.Code != http.StatusOK || calls.Load() != 1 {
		t.Fatalf("first request=%d calls=%d", w.Code, calls.Load())
	}
	closeGate()
	w = httptest.NewRecorder()
	guarded.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/console/inspect", nil))
	if w.Code != http.StatusServiceUnavailable || calls.Load() != 1 {
		t.Fatalf("draining request=%d calls=%d", w.Code, calls.Load())
	}
}

func TestRunGracefulListenerCutsLongLivedStreams(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{})
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		w.(http.Flusher).Flush()
		close(started)
		<-r.Context().Done()
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- runGracefulListener(ctx, ln, handler) }()

	resp, err := http.Get(fmt.Sprintf("http://%s/events/mux", ln.Addr().String()))
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	defer resp.Body.Close()
	<-started

	begin := time.Now()
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("runGracefulListener: %v", err)
		}
	case <-time.After(4 * time.Second):
		t.Fatal("shutdown stalled on a long-lived SSE stream")
	}
	if elapsed := time.Since(begin); elapsed > 4*time.Second {
		t.Fatalf("shutdown took %v, expected a short drain", elapsed)
	}
}
