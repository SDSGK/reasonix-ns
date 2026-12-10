package delegation

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"reasonix/internal/state/sessionstore"
	"slices"
	"strings"
	"sync"
	"time"

	"reasonix/internal/base/fileutil"
	fileencoding "reasonix/internal/base/fileutil/encoding"
	"reasonix/internal/contract/tool"
	"reasonix/internal/state/store"
)

// SubagentSpec describes the current invocation identity.
type SubagentSpec struct {
	Kind string
	Name string
	// Label is what this run was asked to do, in the model's own words. Two
	// runs of the same skill are told apart by it, where the skill's own name
	// says the same thing about both.
	Label string
	// Task is the task the parent handed over, word for word. The record
	// keeps it so a reader sees the work the run was given.
	Task string
	// ContextBrief is what the parent handed over besides the task. It is
	// not kept in the record: only its effect on the capsule is.
	ContextBrief     string
	WorkspaceRoot    string
	ParentSession    string
	ParentToolCallID string
	// ParentTurn is the in-flight marker id of the turn that spawned the run.
	ParentTurn   string
	SystemPrompt string
	// ExecutionID is the execution this run belongs to, allocated before the
	// work was opened. A store ref cannot stand in for it: work the scheduler
	// is holding back has an execution and no transcript yet.
	ExecutionID string
	Registry    *tool.Registry
	ToolContext context.Context
	Model       string
	Effort      string
	// ResumedFrom and UpstreamFrom feed the context capsule only.
	ResumedFrom  string
	UpstreamFrom []string
	// ReadOnly records the boundary the run actually ran under, so a later
	// round on the same transcript inherits it instead of widening it.
	ReadOnly bool
	// Tools is the tool whitelist the run was given, so a later round builds
	// the same tool surface rather than the default one.
	Tools []string
}

// SubagentRun is a prepared transcript run. Call Release exactly once.
type SubagentRun struct {
	Ref        string
	Session    *sessionstore.Session
	Meta       sessionstore.SubagentMeta
	ForkedFrom string

	store   *SubagentStore
	release func()
}

func (r *SubagentRun) Release() {
	if r != nil && r.store != nil && r.Ref != "" {
		r.store.stopFlush(r.Ref)
		r.store.setLive(r.Ref, nil)
	}
	if r != nil && r.release != nil {
		r.release()
		r.release = nil
	}
}

// EphemeralSubagentRun is a non-persisted run for callers without an owning
// parent session — e.g. headless `reasonix run`, which never mints a session
// path. Its empty Ref makes the store's MarkRunning/SaveCompleted/SaveFailed
// methods no-op and keeps FormatSubagentResult from emitting a transcript
// reference, so the sub-agent behaves as it did before transcripts existed.
func EphemeralSubagentRun(systemPrompt string) *SubagentRun {
	return &SubagentRun{Session: sessionstore.NewSession(systemPrompt)}
}

// SubagentStore persists sub-agent transcripts under config.SessionDir()/subagents.
// Its locks are process-local; cross-process mutation is intentionally out of v1.
type SubagentStore struct {
	dir                string
	destroyed          func(parentSession string) bool
	parentSessionProbe func(sessionPath string) bool

	// cleanupBeforeReread is a test seam for deterministic lease interleavings.
	cleanupBeforeReread func(parentSession, ref string)

	mu     sync.Mutex
	locked map[string]bool
	// queued holds what each run this process is holding back waits for, by
	// reference. A run is marked running when it is opened, which is before it
	// has a slot: without this, a run waiting for one reads as working, and a
	// batch of four looks like one that works and three that stopped.
	queued map[string]string
	// done is closed when a run reaches a terminal state, so a reader waiting
	// for its answer is released the moment the answer exists. A run that
	// finished in another process is seen through its record instead.
	done map[string]chan struct{}
	// live holds the conversation of every run this process is executing, so a
	// reader sees a child while it works: its file is written only at the end.
	live map[string]*liveRun
	// flushers holds the periodic transcript writer of every run this process
	// is executing, so a killed process leaves the work it had done readable.
	flushers map[string]*transcriptFlusher
}

func NewSubagentStore(dir string) *SubagentStore {
	if strings.TrimSpace(dir) == "" {
		return nil
	}
	return &SubagentStore{dir: dir, locked: map[string]bool{}, live: map[string]*liveRun{},
		queued: map[string]string{}, done: map[string]chan struct{}{}, flushers: map[string]*transcriptFlusher{}}
}

// markDone releases whoever waits for this run's answer. The record is written
// first, so a waiter that wakes reads a finished run.
func (s *SubagentStore) markDone(ref string) {
	if s == nil || ref == "" {
		return
	}
	s.mu.Lock()
	ch, ok := s.done[ref]
	delete(s.done, ref)
	s.mu.Unlock()
	if ok {
		close(ch)
	}
}

// doneChan returns the signal closed when the run finishes, creating it when
// this is the first waiter.
func (s *SubagentStore) doneChan(ref string) <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.done == nil {
		s.done = map[string]chan struct{}{}
	}
	ch, ok := s.done[ref]
	if !ok {
		ch = make(chan struct{})
		s.done[ref] = ch
	}
	return ch
}

// WaitForResult blocks until the run named by ref reaches a terminal state, so
// a caller that wants an answer waits for it instead of polling for it.
//
// A run this process is executing releases the wait through its own signal; a
// run that finished elsewhere is seen through its record. The wait is bounded
// by the caller's timeout either way, and guidance arriving while it holds
// releases it too: a turn that cannot be steered is a turn that cannot be
// interrupted.
func (s *SubagentStore) WaitForResult(ctx context.Context, ref string, timeout time.Duration, wake <-chan struct{}) (sessionstore.SubagentStatus, error) {
	if s == nil {
		return "", fmt.Errorf("subagent result storage is not available")
	}
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return "", fmt.Errorf("subagent reference is required")
	}
	deadline := time.Now().Add(timeout)
	for {
		meta, err := s.LoadMeta(ref)
		if err != nil {
			return "", err
		}
		if meta.Status != sessionstore.SubagentRunning {
			return meta.Status, nil
		}
		if timeout <= 0 || !time.Now().Before(deadline) {
			return meta.Status, nil
		}
		ch := s.doneChan(ref)
		timer := time.NewTimer(200 * time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return sessionstore.SubagentRunning, ctx.Err()
		case <-wake:
			timer.Stop()
			return sessionstore.SubagentRunning, fmt.Errorf("waiting for subagent reference %q was interrupted by guidance", ref)
		case <-ch:
			timer.Stop()
		case <-timer.C:
		}
	}
}

// MarkQueued records that a run is waiting, and what waits it.
func (s *SubagentStore) MarkQueued(ref, cause string) {
	if s == nil || strings.TrimSpace(ref) == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.queued == nil {
		s.queued = map[string]string{}
	}
	s.queued[ref] = cause
}

// ClearQueued records that a run stopped waiting: it has its slot now.
func (s *SubagentStore) ClearQueued(ref string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.queued, ref)
}

// QueuedCause names what a run waits for, or empty when it is not waiting.
func (s *SubagentStore) QueuedCause(ref string) string {
	if s == nil {
		return ""
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.queued[ref]
}

// WithDestroyedChecker makes saves for destroyed parent sessions no-op. This is
// used when a background sub-agent is cancelled because its parent session was
// cleared or moved out of active history.
func (s *SubagentStore) WithDestroyedChecker(fn func(parentSession string) bool) *SubagentStore {
	if s != nil {
		s.destroyed = fn
	}
	return s
}

// WithParentSessionProbe installs a process-local liveness check used before
// stale cleanup probes a parent transcript lease. Desktop supplies this for
// tabs and builds that are live before their durable lease is bound. A nil
// probe preserves the lease-only behavior used by CLI and server frontends.
func (s *SubagentStore) WithParentSessionProbe(fn func(sessionPath string) bool) *SubagentStore {
	if s != nil {
		s.parentSessionProbe = fn
	}
	return s
}

// DeleteSubagentsByParent permanently removes sub-agent artifacts owned by a
// parent session. Missing counterpart files are ignored.
func DeleteSubagentsByParent(sessionDir, parentSession string) error {
	artifacts, err := sessionstore.ListSubagentsByParent(sessionDir, parentSession)
	if err != nil {
		return err
	}
	for _, artifact := range artifacts {
		// A sub-agent transcript owns the same sidecars as any other, image
		// blobs and spilled output included.
		if err := store.RemoveSessionArtifacts(artifact.SessionPath, artifact.MetaPath); err != nil {
			return err
		}
	}
	return nil
}

// CleanupStaleRunning marks persisted running sub-agents as interrupted while
// holding each parent transcript's session lease. A live parent in this or
// another process therefore keeps its children untouched, while crash leftovers
// remain repairable before this process accepts new background work.
func (s *SubagentStore) CleanupStaleRunning() (int, error) {
	if s == nil {
		return 0, nil
	}
	// On Windows, os.ReadDir can report ERROR_DIRECTORY as an IsNotExist
	// error when the store path is a regular file. Check the leaf first so a
	// malformed store stays a startup error instead of an absent store.
	info, err := os.Stat(s.dir)
	if err != nil {
		if os.IsNotExist(err) {
			return 0, nil
		}
		return 0, err
	}
	if !info.IsDir() {
		return 0, fmt.Errorf("subagent store path %q is not a directory", s.dir)
	}
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		// Windows reports a non-directory at this path as ENOENT, so a plain
		// IsNotExist check would silently accept a corrupt store instead of
		// surfacing it. Only treat it as "no store yet" when nothing is there.
		if os.IsNotExist(err) {
			if _, statErr := os.Lstat(s.dir); statErr != nil {
				return 0, nil
			}
		}
		return 0, err
	}
	now := time.Now().UTC()
	parents, cleaned, err := s.collectStaleParents(entries, now)
	if err != nil {
		return 0, err
	}
	return s.interruptStaleParents(parents, cleaned, now)
}

// staleParent groups the sub-agent references that share one parent session
// with the parent transcript whose lease guards them.
type staleParent struct {
	sessionPath string
	refs        []string
}

// collectStaleParents scans the store's metadata for runs still marked
// running and groups them by the parent session that owns them. A run marked
// running before this process began belongs to an earlier one: its executor
// is gone, so nothing is behind it and no parent can finish it, and it is
// interrupted here rather than waiting for the parent check.
func (s *SubagentStore) collectStaleParents(entries []os.DirEntry, now time.Time) (map[string]*staleParent, int, error) {
	parents := map[string]*staleParent{}
	cleaned := 0
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".meta.json") {
			continue
		}
		ref := strings.TrimSuffix(entry.Name(), ".meta.json")
		if !sessionstore.ValidSubagentRef(ref) {
			continue
		}
		meta, err := s.LoadMeta(ref)
		if err != nil {
			// A corrupt metadata file (truncated write, killed process) must
			// not abort startup. Content decode failures are skipped; genuine
			// file I/O errors stay fatal so storage problems remain visible.
			if sessionstore.IsSubagentMetaDecodeError(err) {
				continue
			}
			return nil, 0, err
		}
		if meta.Status != sessionstore.SubagentRunning {
			continue
		}
		// Marking it is safe whatever the parent does: the run owns nothing a
		// parent could complete. The cleanup below judges only the parent, so
		// a live one keeps this child forever and a window polls a dead run.
		if meta.UpdatedAt.Before(processStarted) {
			meta.Status = sessionstore.SubagentInterrupted
			meta.UpdatedAt = now
			if err := s.saveMeta(meta); err != nil {
				return nil, 0, err
			}
			cleaned++
			continue
		}
		parentSession := strings.TrimSpace(meta.ParentSession)
		sessionPath, ok := s.parentSessionPath(parentSession)
		if !ok {
			// Old or malformed metadata without a provable parent cannot
			// authorize a destructive lifecycle rewrite.
			continue
		}
		parent := parents[parentSession]
		if parent == nil {
			parent = &staleParent{sessionPath: sessionPath}
			parents[parentSession] = parent
		}
		parent.refs = append(parent.refs, ref)
	}
	return parents, cleaned, nil
}

// interruptStaleParents marks the runs of every stale parent as interrupted,
// holding that parent's session lease so a live owner keeps its children.
func (s *SubagentStore) interruptStaleParents(parents map[string]*staleParent, cleaned int, now time.Time) (int, error) {
	for _, parentID := range slices.Sorted(maps.Keys(parents)) {
		parent := parents[parentID]
		if s.parentSessionProbe != nil && s.parentSessionProbe(parent.sessionPath) {
			continue
		}
		lease, err := sessionstore.TryAcquireSessionLease(parent.sessionPath)
		if errors.Is(err, sessionstore.ErrSessionLeaseHeld) {
			continue
		}
		if err != nil {
			return cleaned, fmt.Errorf("acquire parent session lease %q: %w", parentID, err)
		}
		for _, ref := range parent.refs {
			if s.cleanupBeforeReread != nil {
				s.cleanupBeforeReread(parentID, ref)
			}
			// Re-read after acquiring the parent lease: the former owner may
			// have completed the child between the initial scan and handoff.
			meta, err := s.LoadMeta(ref)
			if err != nil {
				if sessionstore.IsSubagentMetaDecodeError(err) {
					continue
				}
				lease.Release()
				return cleaned, err
			}
			if meta.Status != sessionstore.SubagentRunning || strings.TrimSpace(meta.ParentSession) != parentID {
				continue
			}
			meta.Status = sessionstore.SubagentInterrupted
			meta.UpdatedAt = now
			if err := s.saveMeta(meta); err != nil {
				lease.Release()
				return cleaned, err
			}
			cleaned++
		}
		lease.Release()
	}
	return cleaned, nil
}

func (s *SubagentStore) parentSessionPath(parentSession string) (string, bool) {
	parentSession = strings.TrimSpace(parentSession)
	if parentSession == "" || parentSession == "." || parentSession == ".." || filepath.Base(parentSession) != parentSession {
		return "", false
	}
	return filepath.Join(filepath.Dir(s.dir), parentSession+".jsonl"), true
}

func (s *SubagentStore) PrepareFresh(spec SubagentSpec) (*SubagentRun, error) {
	if s == nil {
		return nil, fmt.Errorf("subagent transcript store is required")
	}
	if err := requireParentSession(spec); err != nil {
		return nil, err
	}
	if err := requireExecution(spec); err != nil {
		return nil, err
	}
	ref, err := s.newRef()
	if err != nil {
		return nil, err
	}
	release, err := s.lock(ref)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	meta := metaFromSpec(ref, sessionstore.SubagentRunning, now, now, spec)
	return &SubagentRun{Ref: ref, Session: sessionstore.NewSession(spec.SystemPrompt), Meta: meta, store: s, release: release}, nil
}

var (
	// ErrSubagentFinished says the run named is over: it cannot be talked to
	// any more. A run that is still working can be steered; one that has ended
	// cannot, because the round that would carry the message is over.
	ErrSubagentFinished = errors.New("that sub-agent run has finished")
	// ErrSubagentBusy says the run named is being worked on right now, in this
	// process: it holds the run, so a second round cannot open it.
	ErrSubagentBusy = errors.New("that sub-agent run is already running")
)

// processStarted is when this process began. A run marked running before it
// belongs to an earlier process: its executor is gone, and nothing a parent
// does can finish it for them.
var processStarted = time.Now().UTC()

// PrepareContinuation reopens a run for another round: the same reference,
// the same transcript file, and the identity the first round left behind.
// Only the round is new — the parent session still reads the answer from the
// reference it holds. Only a working run may be reopened: an ended run is
// refused, its transcript closed, and a message sent to it now has nowhere to land.
func (s *SubagentStore) PrepareContinuation(ref, parentSession, workspaceRoot string) (*SubagentRun, error) {
	if s == nil {
		return nil, fmt.Errorf("subagent transcript store is required")
	}
	ref = strings.TrimSpace(ref)
	if !sessionstore.ValidSubagentRef(ref) {
		return nil, ErrSubagentNotFound
	}
	meta, err := s.LoadMeta(ref)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, ErrSubagentNotFound
		}
		return nil, err
	}
	meta.Ref = ref
	if err := s.checkOwner(ref, meta, parentSession, workspaceRoot); err != nil {
		return nil, err
	}
	// The record says whether the run is still working. A run this process
	// executes now says running; a finished one says so, and a run whose owner
	// was lost says interrupted — none of which can take another round.
	if meta.Status != sessionstore.SubagentRunning {
		return nil, fmt.Errorf("%w: subagent run %q is %s", ErrSubagentFinished, ref, meta.Status)
	}
	release, err := s.lock(ref)
	if err != nil {
		return nil, err
	}
	sess, err := sessionstore.LoadSession(s.sessionPath(ref))
	if err != nil {
		release()
		return nil, fmt.Errorf("load subagent transcript %q: %w", ref, err)
	}
	return &SubagentRun{Ref: ref, Session: sess, Meta: meta, store: s, release: release}, nil
}

// Describe reports one run of this conversation: the run's identity and where
// it stands. A run of another conversation is refused.
func (s *SubagentStore) Describe(ref, parentSession, workspaceRoot string) (RunInfo, error) {
	ref = strings.TrimSpace(ref)
	if !sessionstore.ValidSubagentRef(ref) {
		return RunInfo{}, ErrSubagentNotFound
	}
	meta, err := s.LoadMeta(ref)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return RunInfo{}, ErrSubagentNotFound
		}
		return RunInfo{}, err
	}
	meta.Ref = ref
	if err := s.checkOwner(ref, meta, parentSession, workspaceRoot); err != nil {
		return RunInfo{}, err
	}
	return s.infoOf(meta), nil
}

func (s *SubagentStore) MarkRunning(run *SubagentRun) error {
	if s == nil || run == nil || run.Ref == "" {
		return nil
	}
	if s.parentDestroyed(run) {
		return nil
	}
	s.setLive(run.Ref, run.Session)
	meta := run.Meta
	meta.Status = sessionstore.SubagentRunning
	meta.UpdatedAt = time.Now().UTC()
	if err := s.saveMeta(meta); err != nil {
		return err
	}
	// The run works from here on, so its transcript starts reaching disk now
	// instead of only when it ends.
	s.startFlush(run)
	return nil
}

func (s *SubagentStore) SaveCompleted(run *SubagentRun) error {
	if s == nil || run == nil || run.Ref == "" {
		return nil
	}
	if s.parentDestroyed(run) {
		return nil
	}
	// The terminal write lands after every partial one, so the finished
	// transcript is the last thing this run writes.
	s.stopFlush(run.Ref)
	if err := s.ensureBranchCreatedAt(s.sessionPath(run.Ref), run.Meta.CreatedAt); err != nil {
		return err
	}
	if err := run.Session.Save(s.sessionPath(run.Ref)); err != nil {
		return err
	}
	meta := run.Meta
	meta.Status = sessionstore.SubagentCompleted
	meta.UpdatedAt = time.Now().UTC()
	// What the run weighed, counted from the conversation it kept: the only
	// record of its cost that outlives the process.
	meta.Tokens = runTokens(run.Session.Snapshot())
	run.Meta = meta
	if err := s.saveMeta(meta); err != nil {
		return err
	}
	// The answer exists now, so whoever waits for it may stop waiting.
	s.markDone(run.Ref)
	return nil
}

func (s *SubagentStore) SaveFailed(run *SubagentRun) error {
	// The terminal record keeps what the run weighed too, so a failed run
	// reads the same as a finished one.
	run.Meta.Tokens = runTokens(run.Session.Snapshot())
	return s.saveTerminal(run, sessionstore.SubagentFailed, "")
}

// ensureBranchCreatedAt seeds the session list sidecar before the first
// transcript save, so the record says when the run started and not when its
// first write landed.
func (s *SubagentStore) ensureBranchCreatedAt(path string, created time.Time) error {
	if _, ok, err := sessionstore.LoadBranchMeta(path); err != nil {
		return err
	} else if ok {
		return nil
	}
	if created.IsZero() {
		created = time.Now().UTC()
	}
	return sessionstore.SaveBranchMetaPreserveUpdated(path, sessionstore.BranchMeta{
		ID:        sessionstore.BranchID(path),
		CreatedAt: created.UTC(),
	})
}

func (s *SubagentStore) LoadMeta(ref string) (sessionstore.SubagentMeta, error) {
	var meta sessionstore.SubagentMeta
	if !sessionstore.ValidSubagentRef(ref) {
		return meta, fmt.Errorf("invalid subagent reference %q", ref)
	}
	data, err := fileencoding.ReadFileUTF8(s.metaPath(ref))
	if err != nil {
		return meta, fmt.Errorf("load subagent metadata %q: %w", ref, err)
	}
	if err := json.Unmarshal(data, &meta); err != nil {
		return meta, &sessionstore.SubagentMetaDecodeError{Ref: ref, Err: err}
	}
	return meta, nil
}

func (s *SubagentStore) lock(ref string) (func(), error) {
	if !sessionstore.ValidSubagentRef(ref) {
		return nil, fmt.Errorf("invalid subagent reference %q", ref)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.locked[ref] {
		return nil, fmt.Errorf("%w: subagent reference %q; retry after it finishes", ErrSubagentBusy, ref)
	}
	s.locked[ref] = true
	return func() {
		s.mu.Lock()
		delete(s.locked, ref)
		s.mu.Unlock()
	}, nil
}

// held reports whether this process is running the child right now, which is
// what separates a live "running" record from a crash leftover.
func (s *SubagentStore) held(ref string) bool {
	if s == nil {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.locked[ref]
}

func (s *SubagentStore) newRef() (string, error) {
	var b [6]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return "sa_" + time.Now().UTC().Format("20060102_150405_000000000") + "_" + hex.EncodeToString(b[:]), nil
}

func (s *SubagentStore) sessionPath(ref string) string { return filepath.Join(s.dir, ref+".jsonl") }
func (s *SubagentStore) metaPath(ref string) string    { return filepath.Join(s.dir, ref+".meta.json") }

func (s *SubagentStore) saveMeta(meta sessionstore.SubagentMeta) error {
	if err := os.MkdirAll(s.dir, 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	tmp, err := os.CreateTemp(s.dir, ".subagent-meta.*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpPath)
		return err
	}
	return fileutil.ReplaceFile(tmpPath, s.metaPath(meta.Ref))
}

func (s *SubagentStore) parentDestroyed(run *SubagentRun) bool {
	if s == nil || s.destroyed == nil || run == nil {
		return false
	}
	return s.destroyed(run.Meta.ParentSession)
}

func bytesHash(data []byte) string {
	h := sha256.Sum256(data)
	return hex.EncodeToString(h[:])
}

func (s *SubagentStore) isAncestorSession(ancestor, current string) (bool, error) {
	ancestor = strings.TrimSpace(ancestor)
	current = strings.TrimSpace(current)
	if ancestor == "" || current == "" {
		return false, nil
	}
	seen := map[string]bool{}
	for cursor := current; cursor != ""; {
		if seen[cursor] {
			return false, fmt.Errorf("%w: cycle at session %q", errLineageUnproven, cursor)
		}
		seen[cursor] = true
		// Route through parentSessionPath so both the caller-provided id and every
		// parent id read from disk metadata get the same bare-filename validation —
		// a raw Join would let "../"-shaped ids escape the session directory.
		metaPath, valid := s.parentSessionPath(cursor)
		if !valid {
			return false, fmt.Errorf("%w: invalid session identifier %q", errLineageUnproven, cursor)
		}
		meta, ok, err := sessionstore.LoadBranchMeta(metaPath)
		if err != nil {
			return false, err
		}
		if !ok {
			return false, fmt.Errorf("%w: missing branch metadata for session %q", errLineageUnproven, cursor)
		}
		if strings.TrimSpace(meta.ID) != cursor {
			return false, fmt.Errorf("%w: branch metadata for session %q declares id %q", errLineageUnproven, cursor, meta.ID)
		}
		if cursor == ancestor {
			return true, nil
		}
		parent := strings.TrimSpace(meta.ParentID)
		cursor = parent
	}
	return false, nil
}
