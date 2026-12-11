package builtin

import (
	"context"
	"io"
	"testing"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/tool"
	"reasonix/internal/tools/jobs"
)

// A wait that actually held the turn on a still-running job marks a genuine
// blocking wait. The agent turns this into a receipt the no-progress watch
// treats as observable progress.
func TestWaitMarksBlockingWaitWhenJobStillRunning(t *testing.T) {
	m := jobs.NewManager(event.Discard)
	defer m.Close()
	ctx := jobs.WithSession(jobs.WithManager(context.Background(), m), "session")
	ctx, sink := tool.WithBlockingWaitSink(ctx)
	j := m.StartForSession("session", "task", "slow", func(jobCtx context.Context, _ io.Writer) (string, error) {
		<-jobCtx.Done()
		return "", jobCtx.Err()
	})
	defer m.Kill(j.ID)

	if _, err := (waitJob{}).Execute(ctx, []byte(`{"job_ids":["`+j.ID+`"],"timeout_seconds":1}`)); err != nil {
		t.Fatalf("wait: %v", err)
	}
	if !sink.Waited() {
		t.Fatal("a wait that held the turn on a running job did not mark a blocking wait")
	}
}

// A wait with no jobs returns at once and holds nothing: it must not be marked,
// or a model could spam instant waits to defeat the no-progress watch.
func TestWaitDoesNotMarkWhenNoJobs(t *testing.T) {
	m := jobs.NewManager(event.Discard)
	defer m.Close()
	ctx := jobs.WithSession(jobs.WithManager(context.Background(), m), "session")
	ctx, sink := tool.WithBlockingWaitSink(ctx)

	if _, err := (waitJob{}).Execute(ctx, []byte(`{"job_ids":[],"timeout_seconds":1}`)); err != nil {
		t.Fatalf("wait: %v", err)
	}
	if sink.Waited() {
		t.Fatal("a wait with no jobs marked a blocking wait")
	}
}

// A wait that parks announces begin/end once each, so the host can bracket the
// "waiting on background work" phase around exactly that span.
func TestWaitAnnouncesPhaseAroundARealBlock(t *testing.T) {
	m := jobs.NewManager(event.Discard)
	defer m.Close()
	ctx := jobs.WithSession(jobs.WithManager(context.Background(), m), "session")
	var began, ended int
	ctx = tool.WithWaitPhaseReporter(ctx, func() { began++ }, func() { ended++ })
	j := m.StartForSession("session", "task", "slow", func(jobCtx context.Context, _ io.Writer) (string, error) {
		<-jobCtx.Done()
		return "", jobCtx.Err()
	})
	defer m.Kill(j.ID)

	if _, err := (waitJob{}).Execute(ctx, []byte(`{"job_ids":["`+j.ID+`"],"timeout_seconds":1}`)); err != nil {
		t.Fatalf("wait: %v", err)
	}
	if began != 1 || ended != 1 {
		t.Fatalf("phase callbacks = (%d, %d), want (1, 1)", began, ended)
	}
}

// A wait with nothing to wait for announces no phase: there is no block to
// show, and a begin/end pair around an instant return would just flicker.
func TestWaitAnnouncesNoPhaseWithNoJobs(t *testing.T) {
	m := jobs.NewManager(event.Discard)
	defer m.Close()
	ctx := jobs.WithSession(jobs.WithManager(context.Background(), m), "session")
	var began, ended int
	ctx = tool.WithWaitPhaseReporter(ctx, func() { began++ }, func() { ended++ })

	if _, err := (waitJob{}).Execute(ctx, []byte(`{"job_ids":[],"timeout_seconds":1}`)); err != nil {
		t.Fatalf("wait: %v", err)
	}
	if began != 0 || ended != 0 {
		t.Fatalf("phase callbacks = (%d, %d), want (0, 0)", began, ended)
	}
}
