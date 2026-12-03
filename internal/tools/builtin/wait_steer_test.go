package builtin

import (
	"context"
	"io"
	"strings"
	"testing"
	"time"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/tool"
	"reasonix/internal/tools/jobs"
)

// Guidance that arrives while a wait holds the turn releases the wait. The
// wait returns so the model can read the guidance; the job it was watching
// keeps running, and the model asks for its output again when it wants it.
func TestWaitIsReleasedWhenGuidanceArrives(t *testing.T) {
	m := jobs.NewManager(event.Discard)
	defer m.Close()
	ctx := jobs.WithSession(jobs.WithManager(context.Background(), m), "session")
	release := make(chan struct{})
	defer close(release)
	j := m.StartForSession("session", "task", "slow", func(jobCtx context.Context, _ io.Writer) (string, error) {
		select {
		case <-release:
		case <-jobCtx.Done():
		}
		return "", jobCtx.Err()
	})
	defer m.Kill(j.ID)

	wake := tool.NewSteerWake()
	ctx = tool.WithSteerWake(ctx, wake)
	go func() {
		time.Sleep(30 * time.Millisecond)
		wake.Broadcast()
	}()

	start := time.Now()
	out, err := (waitJob{}).Execute(ctx, []byte(`{"job_ids":["`+j.ID+`"],"timeout_seconds":300}`))
	if err != nil {
		t.Fatalf("wait: %v", err)
	}
	if elapsed := time.Since(start); elapsed > 10*time.Second {
		t.Fatalf("wait took %v; guidance did not release it", elapsed)
	}
	if !strings.Contains(out, "guidance arrived") {
		t.Fatalf("wait output = %q, want it to say the wait ended because guidance arrived", out)
	}
	// The wait was released; the work it watched was not touched.
	res, _ := m.Wait(context.Background(), []string{j.ID}, jobs.WaitOptions{Timeout: 10 * time.Millisecond})
	if len(res) == 0 || res[0].Status != jobs.Running {
		t.Fatalf("job status = %+v, want it still running: releasing a wait must not cancel the job", res)
	}
}

// A turn with no guidance signal waits exactly as before: the interrupt
// channel is nil, and a nil channel never fires.
func TestWaitWithoutGuidanceSignalWaitsAsBefore(t *testing.T) {
	m := jobs.NewManager(event.Discard)
	defer m.Close()
	ctx := jobs.WithSession(jobs.WithManager(context.Background(), m), "session")
	release := make(chan struct{})
	defer close(release)
	j := m.StartForSession("session", "task", "slow", func(jobCtx context.Context, _ io.Writer) (string, error) {
		select {
		case <-release:
		case <-jobCtx.Done():
		}
		return "", jobCtx.Err()
	})
	defer m.Kill(j.ID)

	out, err := (waitJob{}).Execute(ctx, []byte(`{"job_ids":["`+j.ID+`"],"timeout_seconds":1}`))
	if err != nil {
		t.Fatalf("wait: %v", err)
	}
	if strings.Contains(out, "guidance arrived") {
		t.Fatalf("wait output = %q, want no claim of guidance that never came", out)
	}
}
