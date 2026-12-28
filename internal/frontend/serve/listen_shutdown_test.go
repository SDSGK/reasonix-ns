package serve

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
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
