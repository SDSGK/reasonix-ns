package serve

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/eventwire"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/session/control"
	"reasonix/internal/state/sessionstore"
)

func TestFormatBrowserUserInputs(t *testing.T) {
	for _, tc := range []struct {
		name   string
		inputs []browserUserInput
		want   []string
	}{
		{
			name:   "click named button",
			inputs: []browserUserInput{{Action: "click", Element: browserInputElement{Tag: "BUTTON", AriaLabel: "Save"}}},
			want:   []string{"User took over the built-in browser:", `clicked “Save” button`},
		},
		{
			name:   "input by aria label",
			inputs: []browserUserInput{{Action: "input", Element: browserInputElement{Tag: "INPUT", AriaLabel: "用户名", Value: "abc"}}},
			want:   []string{"set “用户名” input to “abc”"},
		},
		{
			name:   "cleared input",
			inputs: []browserUserInput{{Action: "input", Element: browserInputElement{Tag: "INPUT", AriaLabel: "Name", Value: ""}}},
			want:   []string{"cleared “Name” input"},
		},
		{
			name:   "key press",
			inputs: []browserUserInput{{Action: "key", Key: "Enter"}},
			want:   []string{`pressed “Enter”`},
		},
		{
			name:   "coordinate click",
			inputs: []browserUserInput{{Action: "click", X: 123, Y: 456}},
			want:   []string{"clicked at (123, 456)"},
		},
		{
			name: "repeated action",
			inputs: coalesceBrowserUserInputs([]browserUserInput{
				{Action: "click", Element: browserInputElement{Tag: "BUTTON", AriaLabel: "Save"}},
				{Action: "click", Element: browserInputElement{Tag: "BUTTON", AriaLabel: "Save"}},
			}),
			want: []string{"clicked “Save” button (2 times)"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := formatBrowserUserInputs(tc.inputs)
			for _, want := range tc.want {
				if !strings.Contains(got, want) {
					t.Fatalf("format = %q, want substring %q", got, want)
				}
			}
		})
	}
}

func browserUserInputHub(t *testing.T, prov provider.Provider, onEvent func(event.Event)) (*Hub, *httptest.Server, *control.Controller, *Server, *Broadcaster) {
	t.Helper()
	dir := testenv.TempDir(t)
	exec := agent.New(prov, tool.NewRegistry(), sessionstore.NewSession("sys"), agent.Options{}, event.Discard)
	bc := NewBroadcaster()
	sink := event.FuncSink(func(e event.Event) {
		bc.Emit(e)
		if onEvent != nil {
			onEvent(e)
		}
	})
	c := control.New(control.Options{
		Runner: exec, Executor: exec, Sink: sink,
		SessionDir: dir, SessionPath: filepath.Join(dir, "s.jsonl"),
	})
	t.Cleanup(c.Close)
	srv := &Server{ctrl: c, bc: bc}
	bh := NewBrowserHost()
	h := &Hub{
		opts:     HubOptions{BrowserHost: bh},
		runtimes: map[string]*Runtime{"r1": {Server: srv}},
		order:    []string{"r1"},
	}
	mux := http.NewServeMux()
	h.registerBrowserHostRoutes(mux)
	srvHTTP := httptest.NewServer(mux)
	t.Cleanup(srvHTTP.Close)
	return h, srvHTTP, c, srv, bc
}

func postBrowserUserInput(t *testing.T, url string, action string, el browserInputElement) {
	t.Helper()
	raw, _ := json.Marshal(browserUserInput{Tab: "t1", Action: action, Element: el})
	body, _ := json.Marshal([]browserFrame{{Conn: "1", UserInput: raw}})
	resp, err := http.Post(url+"/browser-host/frames", "application/json", bytes.NewReader(body))
	if err != nil || resp.StatusCode != http.StatusNoContent {
		t.Fatalf("post user input: %v %v", err, resp)
	}
	resp.Body.Close()
}

func TestBrowserUserInputSteersRunningTurn(t *testing.T) {
	prov := newOriginSteerProvider()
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
	_, srvHTTP, c, srv, _ := browserUserInputHub(t, prov, sink)

	c.Submit("fill the form")
	select {
	case <-prov.started:
	case <-time.After(20 * time.Second):
		t.Fatal("the turn never reached the provider")
	}

	postBrowserUserInput(t, srvHTTP.URL, "click", browserInputElement{Tag: "BUTTON", AriaLabel: "Save"})
	postBrowserUserInput(t, srvHTTP.URL, "input", browserInputElement{Tag: "INPUT", AriaLabel: "用户名", Value: "abc"})
	prov.unblock()
	select {
	case <-done:
	case <-time.After(20 * time.Second):
		t.Fatal("the turn never finished")
	}

	mu.Lock()
	defer mu.Unlock()
	if len(steers) != 2 {
		t.Fatalf("Steer events = %d, want 2", len(steers))
	}
	for _, e := range steers {
		if e.HostAuthored {
			t.Fatalf("Steer.HostAuthored = true, want the person's own guidance: %q", e.Text)
		}
		if !strings.Contains(e.Text, "User took over the built-in browser:") {
			t.Fatalf("steer text = %q", e.Text)
		}
	}
	if !strings.Contains(steers[0].Text, "clicked “Save” button") ||
		!strings.Contains(steers[1].Text, "set “用户名” input to “abc”") {
		t.Fatalf("steer texts = %q / %q", steers[0].Text, steers[1].Text)
	}
	hist := srv.projectedHistory()
	found := 0
	for _, m := range hist {
		if m.Role == "user" && m.Steer && strings.Contains(m.Content, "User took over the built-in browser:") {
			found++
		}
	}
	if found != 2 {
		t.Fatalf("history steer records = %d, want 2; history = %+v", found, hist)
	}
}

func TestBrowserUserInputWithoutRunningTurnOnlyRecords(t *testing.T) {
	prov := newOriginSteerProvider()
	_, srvHTTP, _, _, bc := browserUserInputHub(t, prov, nil)
	frames, cancel := bc.Subscribe()
	defer cancel()

	postBrowserUserInput(t, srvHTTP.URL, "input", browserInputElement{Tag: "INPUT", AriaLabel: "Name", Value: "abc"})
	var notice eventwire.Event
	found := false
	deadline := time.After(5 * time.Second)
	for !found {
		select {
		case f := <-frames:
			var e eventwire.Event
			if json.Unmarshal(f.Data, &e) == nil && e.Kind == "notice" && strings.Contains(e.Text, "User took over the built-in browser:") {
				notice, found = e, true
			}
		case <-deadline:
			t.Fatal("no user-visible notice was emitted")
		}
	}
	if !strings.Contains(notice.Text, "set “Name” input to “abc”") {
		t.Fatalf("notice text = %q", notice.Text)
	}
	prov.mu.Lock()
	requests := prov.requests
	prov.mu.Unlock()
	if requests != 0 {
		t.Fatalf("provider requests = %d, want 0 (no new turn)", requests)
	}
}
