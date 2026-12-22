package builtin

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"reasonix/internal/contract/event"
	"reasonix/internal/tools/jobs"
)

// A foreground call that settles inside the sync window returns exactly like a
// direct foreground run: the command's own output, no job id, no
// auto-promotion note — the model cannot tell the difference.
func TestForegroundBashSettlesInsideTheWindow(t *testing.T) {
	m := jobs.NewManager(event.Discard)
	defer m.Close()
	ctx := jobs.WithManager(context.Background(), m)
	res, err := (bash{}).Execute(ctx, []byte(`{"command":"echo hi-from-fg"}`))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(res, "auto-promoted") || strings.Contains(res, "background job") {
		t.Fatalf("a call that settled inside the window was reported as background: %q", res)
	}
	if !strings.Contains(res, "hi-from-fg") {
		t.Fatalf("output lost on the foreground path: %q", res)
	}
	if running := m.Running(); len(running) != 0 {
		t.Fatalf("a settled command should not stay in the running table: %+v", running)
	}
}

// A foreground call still running past the sync window is handed back as a
// background job: the model gets the job id and moves on, and the command
// keeps running under the manager until it finishes.
func TestForegroundBashPromotesPastTheWindow(t *testing.T) {
	m := jobs.NewManager(event.Discard)
	defer m.Close() // teardown kills the promoted sleep, no test residue
	ctx := jobs.WithManager(context.Background(), m)
	res, err := (bash{}).Execute(ctx, []byte(`{"command":"sleep 30"}`))
	if err != nil {
		t.Fatalf("a promoted call must not fail: %v", err)
	}
	if !strings.Contains(res, "auto-promoted") || !strings.Contains(res, "background job") {
		t.Fatalf("a past-window call was not handed back as background: %q", res)
	}
	if !strings.Contains(res, "bash_output") {
		t.Error("the promotion note lost the bash_output follow-up hint")
	}
	if running := m.Running(); len(running) != 1 {
		t.Fatalf("the promoted command should still be running under the manager: %+v", running)
	}
}

// A quick foreground call must not leave a "background job finished" card in
// the conversation: the person never saw it as a background task.
func TestQuickForegroundEmitsNoJobFinishedNotice(t *testing.T) {
	var mu sync.Mutex
	var finished []event.Event
	sink := event.FuncSink(func(e event.Event) {
		if e.Code == event.NoticeCodeJobFinished {
			mu.Lock()
			finished = append(finished, e)
			mu.Unlock()
		}
	})
	m := jobs.NewManager(sink)
	defer m.Close()
	ctx := jobs.WithManager(context.Background(), m)
	res, err := (bash{}).Execute(ctx, []byte(`{"command":"echo quick"}`))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(res, "quick") {
		t.Fatalf("output lost: %q", res)
	}
	mu.Lock()
	got := len(finished)
	mu.Unlock()
	if got != 0 {
		t.Fatalf("quick foreground emitted %d job_finished notices, want 0", got)
	}
}

// countingCompletionObserver records the events that would become a host
// continuation turn — the transcript card the person sees as "后台任务已结束".
type countingCompletionObserver struct {
	mu     sync.Mutex
	events []jobs.CompletionEvent
}

func (o *countingCompletionObserver) OnJobCompletion(_ context.Context, ev jobs.CompletionEvent) error {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.events = append(o.events, ev)
	return nil
}

func (o *countingCompletionObserver) count() int {
	o.mu.Lock()
	defer o.mu.Unlock()
	return len(o.events)
}

// A quick foreground command must not publish a completion event at all. The
// observer turns every completion into a host continuation turn that the
// transcript renders as a "后台任务已结束" card; a command that settled inside
// the sync window was never a background task, so there is nothing to report.
func TestQuickForegroundPublishesNoCompletion(t *testing.T) {
	m := jobs.NewManager(event.Discard)
	defer m.Close()
	obs := &countingCompletionObserver{}
	m.SetCompletionObserver(obs)
	ctx := jobs.WithManager(context.Background(), m)
	res, err := (bash{}).Execute(ctx, []byte(`{"command":"echo quick"}`))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(res, "quick") {
		t.Fatalf("output lost: %q", res)
	}
	if got := obs.count(); got != 0 {
		t.Fatalf("quick foreground published %d completion events, want 0", got)
	}
	if queued := m.DrainCompletedNote(); queued != "" {
		t.Fatalf("quick foreground left a completion note: %q", queued)
	}
}

// A call that outlives the sync window is a real background job again; its
// completion must still be reported once it finishes.
func TestPromotedForegroundStillEmitsJobFinishedNotice(t *testing.T) {
	var mu sync.Mutex
	var finished []event.Event
	sink := event.FuncSink(func(e event.Event) {
		if e.Code == event.NoticeCodeJobFinished {
			mu.Lock()
			finished = append(finished, e)
			mu.Unlock()
		}
	})
	m := jobs.NewManager(sink)
	defer m.Close()
	ctx := jobs.WithManager(context.Background(), m)
	res, err := (bash{}).Execute(ctx, []byte(`{"command":"sleep 6"}`))
	if err != nil || !strings.Contains(res, "auto-promoted") {
		t.Fatalf("sleep did not promote: %q, %v", res, err)
	}
	// Wait for the promoted job to finish on its own.
	deadline := time.Now().Add(6 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		got := len(finished)
		mu.Unlock()
		if got > 0 {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("promoted job finished without a job_finished notice")
}

// A promoted job is a real background task: its completion still reaches the
// observer so the session wakes up with the result.
func TestPromotedForegroundStillPublishesCompletion(t *testing.T) {
	m := jobs.NewManager(event.Discard)
	defer m.Close()
	obs := &countingCompletionObserver{}
	m.SetCompletionObserver(obs)
	ctx := jobs.WithManager(context.Background(), m)
	res, err := (bash{}).Execute(ctx, []byte(`{"command":"sleep 6"}`))
	if err != nil || !strings.Contains(res, "auto-promoted") {
		t.Fatalf("sleep did not promote: %q, %v", res, err)
	}
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		if obs.count() > 0 {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("promoted job finished without publishing a completion event")
}
