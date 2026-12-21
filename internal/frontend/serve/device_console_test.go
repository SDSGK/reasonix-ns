package serve

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/frontend/console"
)

// fakeConsoleRuntime records actions and returns a stable project list.
type fakeConsoleRuntime struct {
	projects []console.Project
	warnings []string
	actions  []string
	failWith error
}

func (f *fakeConsoleRuntime) Projects() ([]console.Project, []string) {
	return f.projects, f.warnings
}
func (f *fakeConsoleRuntime) Start(id string) error {
	f.actions = append(f.actions, "start:"+id)
	return f.failWith
}
func (f *fakeConsoleRuntime) StartPath(dir string) error {
	f.actions = append(f.actions, "launch:"+dir)
	return f.failWith
}
func (f *fakeConsoleRuntime) StopPath(dir string) error {
	f.actions = append(f.actions, "recall:"+dir)
	return f.failWith
}
func (f *fakeConsoleRuntime) RestartPath(dir string) error {
	f.actions = append(f.actions, "restartpath:"+dir)
	return f.failWith
}
func (f *fakeConsoleRuntime) Stop(id string) error {
	f.actions = append(f.actions, "stop:"+id)
	return f.failWith
}
func (f *fakeConsoleRuntime) Restart(id string) error {
	f.actions = append(f.actions, "restart:"+id)
	return f.failWith
}

func newConsoleTestRoutes(t *testing.T, rt ConsoleRuntime) (*ConsoleRoutes, string) {
	t.Helper()
	dir := testenv.TempDir(t)
	return NewConsoleRoutes(rt, dir), dir
}

func TestConsoleAccessOf(t *testing.T) {
	hostReq := httptest.NewRequest(http.MethodGet, "/console/projects", nil)
	if a := consoleAccessOf(hostReq); !a.Host || a.DeviceID != "" {
		t.Fatalf("host request misread: %+v", a)
	}
	deviceReq := httptest.NewRequest(http.MethodGet, "/console/projects", nil)
	deviceReq = deviceReq.WithContext(withDeviceReach(context.Background(), "phone-1", 0))
	if a := consoleAccessOf(deviceReq); a.Host || a.DeviceID != "phone-1" {
		t.Fatalf("device request misread: %+v", a)
	}
}

func TestConsoleListProjects(t *testing.T) {
	rt := &fakeConsoleRuntime{
		projects: []console.Project{{ID: "shyjj/qygl", Name: "qygl", Source: console.SourceConsole}},
		warnings: []string{"a folder is gone"},
	}
	routes, _ := newConsoleTestRoutes(t, rt)
	mux := http.NewServeMux()
	routes.Register(mux)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/console/projects", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var view console.ProjectsView
	if err := json.Unmarshal(rec.Body.Bytes(), &view); err != nil {
		t.Fatal(err)
	}
	if len(view.Projects) != 1 || view.Projects[0].ID != "shyjj/qygl" {
		t.Fatalf("bad projects in response: %+v", view)
	}
	if len(view.Warnings) != 1 {
		t.Fatalf("bad warnings: %+v", view.Warnings)
	}
}

func TestConsoleHostActionNeedsNoConfirm(t *testing.T) {
	rt := &fakeConsoleRuntime{}
	routes, _ := newConsoleTestRoutes(t, rt)
	mux := http.NewServeMux()
	routes.Register(mux)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/console/projects/start/shyjj/qygl", nil)
	req.SetPathValue("id", "shyjj/qygl")
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("host start status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if len(rt.actions) != 1 || rt.actions[0] != "start:shyjj/qygl" {
		t.Fatalf("action not performed: %+v", rt.actions)
	}
}

func TestConsoleDeviceNeedsConfirm(t *testing.T) {
	rt := &fakeConsoleRuntime{}
	routes, _ := newConsoleTestRoutes(t, rt)
	mux := http.NewServeMux()
	routes.Register(mux)

	newDeviceReq := func(body string) *http.Request {
		req := httptest.NewRequest(http.MethodPost, "/console/projects/stop/shyjj/qygl", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.SetPathValue("id", "shyjj/qygl")
		return req.WithContext(withDeviceReach(context.Background(), "phone-1", 0))
	}

	// No confirm -> refused, no action performed.
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, newDeviceReq(`{}`))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("unconfirmed device status = %d, want 400; body = %s", rec.Code, rec.Body.String())
	}
	if len(rt.actions) != 0 {
		t.Fatalf("action performed without confirm: %+v", rt.actions)
	}

	// confirm:true -> performed.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, newDeviceReq(`{"confirm":true}`))
	if rec.Code != http.StatusOK {
		t.Fatalf("confirmed device status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if len(rt.actions) != 1 || rt.actions[0] != "stop:shyjj/qygl" {
		t.Fatalf("confirmed action not performed: %+v", rt.actions)
	}
}

func TestConsoleDeviceActionAudit(t *testing.T) {
	rt := &fakeConsoleRuntime{}
	routes, dir := newConsoleTestRoutes(t, rt)
	mux := http.NewServeMux()
	routes.Register(mux)

	req := httptest.NewRequest(http.MethodPost, "/console/projects/restart/shyjj/qygl", strings.NewReader(`{"confirm":true}`))
	req.Header.Set("Content-Type", "application/json")
	req.SetPathValue("id", "shyjj/qygl")
	req = req.WithContext(withDeviceReach(context.Background(), "phone-7", 2))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}

	body, err := os.ReadFile(filepath.Join(dir, "console-audit.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	var entry consoleAuditEntry
	if err := json.Unmarshal([]byte(strings.TrimSpace(string(body))), &entry); err != nil {
		t.Fatal(err)
	}
	if entry.DeviceID != "phone-7" || entry.Action != "restart" || entry.Project != "shyjj/qygl" || entry.Result != "ok" {
		t.Fatalf("bad audit entry: %+v", entry)
	}
}

func TestConsoleActionFailureRefused(t *testing.T) {
	rt := &fakeConsoleRuntime{failWith: errors.New("port in use")}
	routes, _ := newConsoleTestRoutes(t, rt)
	mux := http.NewServeMux()
	routes.Register(mux)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/console/projects/start/shyjj/qygl", nil)
	req.SetPathValue("id", "shyjj/qygl")
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("status = %d, want 409; body = %s", rec.Code, rec.Body.String())
	}
}

func TestConsoleNoRuntimeRefused(t *testing.T) {
	routes := NewConsoleRoutes(nil, "")
	mux := http.NewServeMux()
	routes.Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/console/projects", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", rec.Code)
	}
}
