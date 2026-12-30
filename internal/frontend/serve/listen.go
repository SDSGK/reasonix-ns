// Listening and shutdown for both hosts: one server, or a hub serving several
// runtimes behind the same listener.
package serve

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"sync"
	"sync/atomic"
	"time"
)

// Run serves until the process is killed. Interactive approval is enabled so
// "ask" decisions surface as approval_request events answered via POST /approve.
func (s *Server) Run(addr string) error {
	s.ctl().EnableInteractiveApproval()
	s.auth.hosts.ListenOn(addr)
	return http.ListenAndServe(addr, s.Handler())
}

// RunGraceful serves with graceful shutdown. It listens for SIGINT/SIGTERM on
// the provided context and drains active connections for up to 10 seconds
// before returning.
func (s *Server) RunGraceful(ctx context.Context, addr string) error {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	return s.RunGracefulListener(ctx, ln)
}

// RunGracefulListener is RunGraceful over a caller-supplied listener. Callers
// that need the real bound address (e.g. --addr 127.0.0.1:0 with --port-file)
// listen first, record ln.Addr(), then hand the listener here.
func (s *Server) RunGracefulListener(ctx context.Context, ln net.Listener) error {
	s.ctl().EnableInteractiveApproval()
	s.auth.hosts.ListenOn(ln.Addr().String())
	return runGracefulListener(ctx, ln, s.Handler())
}

// RunGracefulHandler is RunGracefulListener for a host that serves something
// other than a hub's own handler — a boundary wrapped around it, say — and so
// must not reimplement the drain in order to put one there.
func RunGracefulHandler(ctx context.Context, ln net.Listener, handler http.Handler) error {
	return runGracefulListener(ctx, ln, handler)
}

// runGracefulListener serves handler until ctx ends, then drains for up to ten
// seconds. Shared with the hub, which serves several runtimes behind one
// listener and must shut them down the same way.
func runGracefulListener(ctx context.Context, ln net.Listener, handler http.Handler) error {
	guarded, closing := drainGate(handler)
	var mu sync.Mutex
	conns := map[net.Conn]struct{}{}
	srv := &http.Server{
		Handler:           guarded,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		ConnState: func(c net.Conn, state http.ConnState) {
			mu.Lock()
			defer mu.Unlock()
			switch state {
			case http.StateNew, http.StateActive, http.StateIdle:
				conns[c] = struct{}{}
			default:
				delete(conns, c)
			}
		},
	}
	errCh := make(chan error, 1)
	go func() {
		errCh <- srv.Serve(ln)
	}()
	select {
	case err := <-errCh:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
		closing()
		slog.Info("serve: shutting down gracefully")
		// SSE streams stay active indefinitely. Give in-flight requests a short
		// grace period, then cut the stragglers instead of stalling out 10s.
		cut := time.AfterFunc(1500*time.Millisecond, func() {
			mu.Lock()
			defer mu.Unlock()
			for c := range conns {
				_ = c.Close()
			}
		})
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		err := srv.Shutdown(shutdownCtx)
		cut.Stop()
		if err != nil {
			slog.Warn("serve: graceful shutdown failed", "err", err)
		}
		err = <-errCh
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	}
}

// drainGate refuses requests that arrive on still-open keep-alive connections
// after a drain has begun, so polling cannot keep starting slow scans.
func drainGate(handler http.Handler) (http.Handler, func()) {
	var closing atomic.Bool
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if closing.Load() {
			refuse(w, http.StatusServiceUnavailable, "serve.shutting_down", "the kernel is shutting down", nil)
			return
		}
		handler.ServeHTTP(w, r)
	}), func() { closing.Store(true) }
}
