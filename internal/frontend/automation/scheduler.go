package automation

import (
	"context"
	"log/slog"
	"strconv"
	"strings"
	"time"
)

// Scheduler ticks stored tasks and runs due ones serially.
type Scheduler struct {
	Store  *Store
	Runner Runner
	Now    func() time.Time
}

func parseClock(s string) (int, int, bool) {
	parts := strings.Split(strings.TrimSpace(s), ":")
	if len(parts) != 2 {
		return 0, 0, false
	}
	h, e1 := strconv.Atoi(parts[0])
	m, e2 := strconv.Atoi(parts[1])
	if e1 != nil || e2 != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 0, 0, false
	}
	return h, m, true
}

// due reports whether now has reached the task's next scheduled slot.
func due(t Task, now, last time.Time) bool {
	if !t.Enabled {
		return false
	}
	if t.Repeat == "once" {
		if t.AtUnix <= 0 {
			return false
		}
		slot := time.Unix(t.AtUnix, 0)
		return !now.Before(slot) && now.Sub(slot) < 5*time.Minute && (last.IsZero() || last.Before(slot))
	}
	h, m, ok := parseClock(t.Time)
	if !ok {
		return false
	}
	local := now.Local()
	slot := time.Date(local.Year(), local.Month(), local.Day(), h, m, 0, 0, local.Location())
	switch t.Repeat {
	case "hourly":
		if slot.After(now) {
			slot = slot.Add(-time.Hour)
		}
	case "weekly":
		for slot.Weekday() != time.Sunday || slot.After(now) {
			slot = slot.AddDate(0, 0, -1)
		}
	case "daily":
		if slot.After(now) {
			slot = slot.AddDate(0, 0, -1)
		}
	default:
		return false
	}
	return !now.Before(slot) && now.Sub(slot) < 5*time.Minute && (last.IsZero() || last.Before(slot))
}

// Tick runs every due task once, serially.
func (s *Scheduler) Tick(ctx context.Context) {
	now := time.Now()
	if s.Now != nil {
		now = s.Now()
	}
	if s.Store == nil || s.Runner == nil {
		return
	}
	tasks, _, err := s.Store.List()
	if err != nil {
		slog.Warn("automation: read state failed", "err", err)
		return
	}
	for _, t := range tasks {
		if due(t, now, t.LastRunAt) {
			slog.Info("automation: running task", "id", t.ID, "name", t.Name)
			s.Runner.Run(ctx, t)
		}
	}
}

// Start begins the background loop; the returned stop function ends it.
func (s *Scheduler) Start(ctx context.Context) func() {
	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.Tick(ctx)
			}
		}
	}()
	return func() { <-done }
}
