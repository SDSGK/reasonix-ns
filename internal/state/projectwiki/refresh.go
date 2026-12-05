package projectwiki

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"reasonix/internal/base/filelock"
)

// An automatic refresh is free enough to ship only because it is rare: a burst
// of writes collapses into one scan, and one session never scans the same tree
// more often than the interval allows.
const (
	// RefreshDebounce is how long a project that moved on is left alone
	// before it is rescanned.
	RefreshDebounce = 90 * time.Second
	// RefreshInterval is the shortest gap between two automatic rescans.
	RefreshInterval = 5 * time.Minute
	// lockTimeout bounds how long a writer waits for a wiki another writer holds.
	lockTimeout = 5 * time.Second
)

// Stale reports whether the project moved on since facts were scanned. The
// fingerprint is recomputed from the inputs the scan recorded, so the answer
// never depends on which call path changed the project.
func Stale(root string, facts Facts) bool {
	if facts.Fingerprint == "" {
		return false
	}
	return fingerprint(root, facts) != facts.Fingerprint
}

// Refresh rescans a project whose wiki already exists and keeps what no scan
// can rebuild: the narrative a model wrote and the conventions memory added.
// It reports false when there is no wiki to refresh or another writer holds it
// — a manual regeneration is the user's decision and wins.
func Refresh(root string) (Facts, bool, error) {
	if strings.TrimSpace(root) == "" {
		return Facts{}, false, errors.New("projectwiki: empty project root")
	}
	if _, ok, err := Load(root); err != nil || !ok {
		return Facts{}, false, err
	}
	stamp := MetaStamp(root)
	release, err := filelock.TryAcquire(lockPath(root))
	if err != nil {
		return Facts{}, false, nil
	}
	defer release()
	if MetaStamp(root) != stamp {
		return Facts{}, false, nil
	}
	stored, ok, err := Load(root)
	if err != nil || !ok {
		return Facts{}, false, err
	}
	fresh, err := Scan(root)
	if err != nil {
		return Facts{}, false, err
	}
	fresh.Summary = stored.Summary
	fresh.Conventions = stored.Conventions
	fresh.GeneratedAt = time.Now()
	if err := saveLocked(root, fresh); err != nil {
		return Facts{}, false, err
	}
	return fresh, true, nil
}

// MetaStamp identifies the wiki on disk by its modification time and size, so
// a rewrite is noticed without reading the file again.
func MetaStamp(root string) string {
	info, err := os.Stat(MetaPath(root))
	if err != nil {
		return ""
	}
	return info.ModTime().UTC().Format(time.RFC3339Nano) + ":" + strconv.FormatInt(info.Size(), 10)
}

// AutoRefresh decides when a project that moved on is rescanned. It keeps no
// timer: a turn that finds the wiki stale notes it, and the turn that finds
// both waits spent does the work — so nothing runs behind a session that ended.
type AutoRefresh struct {
	root string
	now  func() time.Time

	mu           sync.Mutex
	pendingSince time.Time
	lastRun      time.Time
}

// NewAutoRefresh returns the pace keeper for one session's project, reading
// time from now.
func NewAutoRefresh(root string, now func() time.Time) *AutoRefresh {
	return &AutoRefresh{root: root, now: now}
}

// Note records that the project may have moved on. Notes inside one debounce
// window are the same burst, so the first one keeps the clock.
func (a *AutoRefresh) Note() {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.pendingSince.IsZero() {
		a.pendingSince = a.now()
	}
}

// Run refreshes the wiki once the debounce and the interval have both elapsed,
// and reports whether it wrote. A failed attempt keeps the note, so the next
// turn after the interval tries again.
func (a *AutoRefresh) Run() (Facts, bool, error) {
	if a == nil {
		return Facts{}, false, nil
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	now := a.now()
	if a.pendingSince.IsZero() || now.Sub(a.pendingSince) < RefreshDebounce {
		return Facts{}, false, nil
	}
	if !a.lastRun.IsZero() && now.Sub(a.lastRun) < RefreshInterval {
		return Facts{}, false, nil
	}
	a.lastRun = now
	facts, ok, err := Refresh(a.root)
	if ok {
		a.pendingSince = time.Time{}
	}
	return facts, ok, err
}

// lockPath is the lock every writer of a project's wiki takes, so a manual
// regeneration and a background refresh cannot interleave their two files.
func lockPath(root string) string { return filepath.Join(Dir(root), "wiki.lock") }
