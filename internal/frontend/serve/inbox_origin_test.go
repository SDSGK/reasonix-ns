package serve

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/session/control"
	"reasonix/internal/state/sessionstore"
)

// originSteerProvider keeps its first turn blocked on the model so a steer
// posted through HTTP lands while the turn is genuinely mid-flight and is
// consumed at the next iteration, exactly as a real provider round-trip is.
type originSteerProvider struct {
	started  chan struct{}
	release  chan struct{}
	unblock  func()
	mu       sync.Mutex
	requests int
}

func newOriginSteerProvider() *originSteerProvider {
	p := &originSteerProvider{started: make(chan struct{}), release: make(chan struct{})}
	p.unblock = sync.OnceFunc(func() { close(p.release) })
	return p
}

func (p *originSteerProvider) Name() string { return "origin-steer" }

func (p *originSteerProvider) Stream(ctx context.Context, req provider.Request) (<-chan provider.Chunk, error) {
	p.mu.Lock()
	p.requests++
	n := p.requests
	p.mu.Unlock()
	ch := make(chan provider.Chunk, 2)
	if n == 1 {
		close(p.started)
		go func() {
			defer close(ch)
			select {
			case <-p.release:
				ch <- provider.Chunk{Type: provider.ChunkText, Text: "ready"}
				ch <- provider.Chunk{Type: provider.ChunkDone}
			case <-ctx.Done():
			}
		}()
		return ch, nil
	}
	ch <- provider.Chunk{Type: provider.ChunkText, Text: "applied"}
	ch <- provider.Chunk{Type: provider.ChunkDone}
	close(ch)
	return ch, nil
}

// TestInboxSteerOriginControlsHostAuthorship drives the real HTTP entry and
// the whole inbox -> steer chain. A steer labelled origin:"host" must reach the
// model as the host's own guidance (event.Steer.HostAuthored), so no client
// draws it as something the person said. Every other origin stays the person's.
func TestInboxSteerOriginControlsHostAuthorship(t *testing.T) {
	for _, tc := range []struct {
		name     string
		body     string
		wantHost bool
	}{
		{"host origin is host-authored", `{"input":"a plan step was removed","intent":"steer","origin":"host"}`, true},
		{"no origin stays the user's", `{"input":"a plan step was removed","intent":"steer"}`, false},
		{"arbitrary origin cannot pass through", `{"input":"a plan step was removed","intent":"steer","origin":"admin"}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := testenv.TempDir(t)
			prov := newOriginSteerProvider()
			exec := agent.New(prov, tool.NewRegistry(), sessionstore.NewSession("sys"), agent.Options{}, event.Discard)

			var mu sync.Mutex
			var steers []event.Event
			done := make(chan struct{}, 1)
			sink := event.FuncSink(func(e event.Event) {
				switch e.Kind {
				case event.Steer:
					mu.Lock()
					steers = append(steers, e)
					mu.Unlock()
				case event.TurnDone:
					select {
					case done <- struct{}{}:
					default:
					}
				}
			})
			c := control.New(control.Options{
				Runner: exec, Executor: exec, Sink: sink,
				SessionDir: dir, SessionPath: filepath.Join(dir, "s.jsonl"),
			})
			defer func() { prov.unblock(); c.Close() }()
			s := &Server{ctrl: c}

			c.Submit("start a turn")
			select {
			case <-prov.started:
			case <-time.After(20 * time.Second):
				t.Fatal("the turn never reached the provider")
			}

			rec := httptest.NewRecorder()
			s.inboxEnqueue(rec, httptest.NewRequest(http.MethodPost, "/inbox/items", strings.NewReader(tc.body)))
			if rec.Code != http.StatusAccepted {
				t.Fatalf("POST /inbox/items = %d %s, want 202", rec.Code, rec.Body.String())
			}

			prov.unblock()
			select {
			case <-done:
			case <-time.After(20 * time.Second):
				t.Fatal("the turn never finished")
			}

			mu.Lock()
			defer mu.Unlock()
			if len(steers) != 1 {
				t.Fatalf("Steer events = %d, want 1", len(steers))
			}
			if got := steers[0]; got.HostAuthored != tc.wantHost {
				t.Fatalf("Steer.HostAuthored = %v, want %v (text=%q)", got.HostAuthored, tc.wantHost, got.Text)
			}
			if !strings.Contains(steers[0].Text, "a plan step was removed") {
				t.Fatalf("steer text = %q, want the guidance the client posted", steers[0].Text)
			}
		})
	}
}
