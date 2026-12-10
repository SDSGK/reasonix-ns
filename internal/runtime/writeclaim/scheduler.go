package writeclaim

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"sync"
	"time"

	"reasonix/internal/contract/agentgraph"
)

// writeRetryInterval is how often a waiting writer looks again at the claims.
// Short enough that a write held for a moment is not felt, long enough that a
// busy session does not spin on the scheduler's mutex.
const writeRetryInterval = 25 * time.Millisecond

// SubagentSlotStatus is the queue lifecycle shown for background sub-agent
// items that share the session scheduler.
type SubagentSlotStatus string

const (
	SubagentSlotQueued  SubagentSlotStatus = "queued"
	SubagentSlotRunning SubagentSlotStatus = "running"
	SubagentSlotDone    SubagentSlotStatus = "done"
	SubagentSlotFailed  SubagentSlotStatus = "failed"
)

// AcquireRequest describes a sub-agent slot request against the session pool.
type AcquireRequest struct {
	// Writer is true for writer-capable runs (spawn_agents without read_only,
	// profile that is not read-only, background items that can write).
	Writer bool
	// WritePaths is the claim held while the slot is active. Empty for
	// read-only work. Whole-workspace claims count as writers and serialize
	// against every other writer.
	WritePaths WritePathSet
	// Nested fails immediately when no capacity is free instead of queueing.
	// Nested sub-agents must not block waiting for a parent-held slot.
	Nested bool
	// Priority is how much work waits on this run in its caller's graph. It
	// orders the queue, never the ceiling, and a caller holding no graph
	// leaves it zero.
	Priority int
	// OnQueued fires once with what held this request back, and whose write claim
	// it is. Nothing else can answer it: by the time the caller runs, the
	// constraint is gone. It may refuse; a wait not recorded is not shown.
	OnQueued func(Held) error
	// Label is optional diagnostics text.
	Label string
}

// Held says what kept a request out of a slot. By names the run whose claim it
// is when the cause is a write claim and that run said what to call itself; Whole
// marks the conflict of two claims that both cover the whole workspace, which is
// what a writer that declared no write_paths holds.
type Held struct {
	Cause agentgraph.WaitCause
	By    string
	Whole bool
}

// claim is a write claim and whose it is.
type claim struct {
	paths WritePathSet
	label string
}

// WriterRole says who is asking for a write reservation. The two roles are
// kept apart because they are not peers: the parent writes in the
// conversation the user is reading, and a child writes in a background run
// nobody is waiting on.
type WriterRole int

const (
	// RoleParent is the main agent's own write.
	RoleParent WriterRole = iota
	// RoleChild is a background sub-agent's write.
	RoleChild
)

// SubagentScheduler is a session-scoped concurrency controller shared by
// spawn_agents, profile skills, and nested sub-agents.
type SubagentScheduler struct {
	mu sync.Mutex

	maxTotal   int
	maxWriters int

	activeTotal   int
	activeWriters int
	activeClaims  []claim
	// parentClaims are write paths held by the parent agent during a write-tool
	// Execute. They block overlapping subagent claims without consuming a
	// subagent concurrency slot (parent is not a subagent).
	parentClaims []claim
	// childWrites are the paths a background sub-agent is writing right now.
	// They are a pool of their own: a child's write in progress is not the
	// parent's, and putting the two in one pool is what let a background run
	// stand in front of the conversation's own write.
	childWrites []claim

	// waiters hold non-nested acquires, drained heaviest first (arrival order
	// within equal priority).
	waiters []*schedulerWaiter
}

type schedulerWaiter struct {
	req    AcquireRequest
	ready  chan struct{}
	failed error
}

// NewSubagentScheduler builds a scheduler with the given limits (normalized).
func NewSubagentScheduler(maxTotal, maxWriters int) *SubagentScheduler {
	maxTotal, maxWriters = NormalizeConcurrencyLimits(maxTotal, maxWriters)
	return &SubagentScheduler{maxTotal: maxTotal, maxWriters: maxWriters}
}

// Limits returns the effective total/writer caps; zero is no limit.
// Queued is how many acquires are waiting for a slot.
func (s *SubagentScheduler) Queued() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.waiters)
}

func (s *SubagentScheduler) Limits() (total, writers int) {
	if s == nil {
		return 0, 0
	}
	return s.maxTotal, s.maxWriters
}

// Acquire reserves a concurrency slot (and optional write claim). Nested
// requests fail immediately when capacity is exhausted. Non-nested requests
// queue until capacity is free or ctx is cancelled.
//
// The returned release function must be called exactly once when the sub-agent
// finishes. release is safe to call even if Acquire returns an error (no-op).
func (s *SubagentScheduler) Acquire(ctx context.Context, req AcquireRequest) (release func(), err error) {
	noop := func() {}
	if s == nil {
		return noop, nil
	}
	if ctx == nil {
		ctx = context.Background()
	}

	s.mu.Lock()
	ok, held := s.canStartLocked(req)
	if ok {
		s.activateLocked(req)
		s.mu.Unlock()
		return s.makeRelease(req), nil
	}
	if req.Nested {
		detail := s.waitDetailLocked(held.Cause)
		s.mu.Unlock()
		return noop, fmt.Errorf("subagent concurrency limit reached (%s); nested subagents fail fast to avoid parent/child slot deadlock", detail)
	}

	w := &schedulerWaiter{req: req, ready: make(chan struct{})}
	s.waiters = append(s.waiters, w)
	s.mu.Unlock()
	// Reported after the unlock: the cause was read under it, and the callback
	// reaches a sink this must not be holding the scheduler's mutex for.
	if req.OnQueued != nil {
		if err := req.OnQueued(held); err != nil {
			return noop, s.abandonWaiter(w, req, err)
		}
	}

	select {
	case <-w.ready:
		if w.failed != nil {
			return noop, w.failed
		}
		return s.makeRelease(req), nil
	case <-ctx.Done():
		s.mu.Lock()
		s.removeWaiterLocked(w)
		s.mu.Unlock()
		// If we were activated between cancel and remove, release.
		select {
		case <-w.ready:
			if w.failed == nil {
				s.makeRelease(req)()
			}
		default:
		}
		return noop, ctx.Err()
	}
}

// abandonWaiter withdraws a request whose wait could not be recorded, taking
// the care the cancellation path takes: capacity may have been granted since
// the refusal, and a slot nobody releases never comes back.
func (s *SubagentScheduler) abandonWaiter(w *schedulerWaiter, req AcquireRequest, cause error) error {
	s.mu.Lock()
	s.removeWaiterLocked(w)
	s.mu.Unlock()
	select {
	case <-w.ready:
		if w.failed == nil {
			s.makeRelease(req)()
		}
	default:
	}
	return cause
}

// TryClaimWritePaths checks whether paths conflict with active claims without
// taking a concurrency slot. Used for diagnostics; prefer ReserveWriteFor
// for real writes so the check is not TOCTOU with a subagent Acquire.
func (s *SubagentScheduler) TryClaimWritePaths(paths WritePathSet) error {
	if s == nil || paths.Empty() {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	err, _ := s.conflictForRoleLocked(RoleParent, paths)
	return err
}

// WriteRequest is one writer's reservation of a set of paths.
type WriteRequest struct {
	// Paths are the paths the write touches. Empty means a read-only call.
	Paths WritePathSet
	// Role says who is writing. The two roles are not peers: the parent
	// writes in the conversation the user is reading, and a child writes in a
	// background run nobody is waiting on.
	Role WriterRole
	// WaitFor is how long the caller waits for a path another writer holds
	// right now before it gives up. Zero means it does not wait.
	WaitFor time.Duration
}

// The two sides wait for different lengths of time. The parent waits longer:
// it is the one the user is watching, and a child writing one file is over in
// a moment. A child does not wait for the parent at all — the parent is the
// conversation, and a background run that cannot write one path is told so
// and picks another.
const (
	parentWriteWait = 5 * time.Second
	childWriteWait  = 2 * time.Second
)

// ParentWriteWait is how long the main agent's own write waits for a
// background run that holds the same path.
func ParentWriteWait() time.Duration { return parentWriteWait }

// ChildWriteWait is how long a background run's write waits for another
// background run that holds the same path.
func ChildWriteWait() time.Duration { return childWriteWait }

// ReserveWrite holds paths against every live claim for one write-tool Execute,
// without taking a slot. Used by the parent, which declares nothing up front,
// and by a run writing a path granted after it started — which the scheduler
// never proved against the runs already going.
func (s *SubagentScheduler) ReserveWrite(paths WritePathSet) (release func(), err error) {
	return s.ReserveWriteFor(context.Background(), WriteRequest{Paths: paths, Role: RoleParent})
}

// ReserveWriteFor holds paths for one write-tool Execute, waiting out the
// writer that holds them when the caller asked to wait.
//
// The parent's own write waits for a background run's write rather than being
// refused: a child writing one file is over in a moment, and a refusal here
// is the conversation losing a turn to work nobody is reading. The other way
// round is not symmetric — a child does not wait for the parent, because the
// child is the one that can pick a different path.
func (s *SubagentScheduler) ReserveWriteFor(ctx context.Context, req WriteRequest) (release func(), err error) {
	noop := func() {}
	if s == nil || req.Paths.Empty() {
		return noop, nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	deadline := time.Now().Add(req.WaitFor)
	for {
		s.mu.Lock()
		err, waitable := s.conflictForRoleLocked(req.Role, req.Paths)
		if err == nil {
			s.holdLocked(req.Role, req.Paths)
			s.mu.Unlock()
			return s.makeWriteRelease(req.Role, req.Paths), nil
		}
		s.mu.Unlock()
		if !waitable || req.WaitFor <= 0 || !time.Now().Before(deadline) {
			return noop, err
		}
		select {
		case <-ctx.Done():
			return noop, ctx.Err()
		case <-time.After(writeRetryInterval):
		}
	}
}

// holdLocked records the paths the writer holds while its write runs.
func (s *SubagentScheduler) holdLocked(role WriterRole, paths WritePathSet) {
	switch role {
	case RoleChild:
		s.childWrites = append(s.childWrites, claim{paths: paths, label: childWriteLabel})
	default:
		s.parentClaims = append(s.parentClaims, claim{paths: paths, label: parentWriteLabel})
	}
}

func (s *SubagentScheduler) makeWriteRelease(role WriterRole, paths WritePathSet) func() {
	var once sync.Once
	return func() {
		once.Do(func() {
			s.mu.Lock()
			if role == RoleChild {
				s.childWrites = removeClaim(s.childWrites, paths)
			} else {
				s.parentClaims = removeClaim(s.parentClaims, paths)
			}
			s.pumpWaitersLocked()
			s.mu.Unlock()
		})
	}
}

// ActiveWriterClaims returns a snapshot of subagent + parent write claims.
func (s *SubagentScheduler) ActiveWriterClaims() []WritePathSet {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]WritePathSet, 0, len(s.activeClaims)+len(s.parentClaims)+len(s.childWrites))
	for _, c := range append(append(slices.Clone(s.activeClaims), s.parentClaims...), s.childWrites...) {
		out = append(out, c.paths)
	}
	return out
}

// conflictForRoleLocked answers whether this writer may hold paths now, and
// whether waiting could help. A wait helps only for a write that is running
// and will end; a claim held for a whole run is a choice, and the answer to
// it is a different path.
//
// A whole-workspace claim is a statement of reach, not of an actual write.
// Two of them are answered by the strict setting, which reserves the whole
// workspace for one run at a time; a whole claim against a named path is
// answered by the named write itself, and only that write is exclusive.
func (s *SubagentScheduler) conflictForRoleLocked(role WriterRole, paths WritePathSet) (error, bool) {
	if paths.Empty() {
		return nil, false
	}
	// A run's declared write scope is a standing claim. Under the optimistic
	// setting it reserves nothing and collides with nothing; under the strict
	// one it is the whole workspace, and only another run can be told to wait.
	for _, active := range s.activeClaims {
		if active.paths.Overlaps(paths) {
			return fmt.Errorf("%w: it is claimed by a running background sub-agent; write a different path, or wait for that sub-agent to finish", ErrWritePathBusy), false
		}
	}
	if role == RoleChild {
		// The parent's write in progress is the conversation's own. A child
		// does not wait for it: it is told, and it picks another path.
		for _, active := range s.parentClaims {
			if writesOverlap(active.paths, paths) {
				return fmt.Errorf("%w: the main agent is writing it right now; write a different path, or retry in a moment", ErrWritePathBusy), false
			}
		}
		for _, active := range s.childWrites {
			if writesOverlap(active.paths, paths) {
				return fmt.Errorf("%w: another background sub-agent is writing it right now; retry in a moment", ErrWritePathBusy), true
			}
		}
		return nil, false
	}
	for _, active := range s.parentClaims {
		if writesOverlap(active.paths, paths) {
			return fmt.Errorf("%w: another write to it is in progress; retry in a moment", ErrWritePathBusy), false
		}
	}
	for _, active := range s.childWrites {
		if writesOverlap(active.paths, paths) {
			return fmt.Errorf("%w: a background sub-agent is writing it right now; retry in a moment", ErrWritePathBusy), true
		}
	}
	return nil, false
}

// writesOverlap reports whether two in-flight writes touch the same file.
// A whole-workspace claim does not: it says where a writer may land, and the
// named write is what actually lands. Two whole claims are left to the
// strict setting, which is where a run that declared nothing is answered.
func writesOverlap(a, b WritePathSet) bool {
	if a.WholeWorkspace || b.WholeWorkspace {
		return false
	}
	return a.Overlaps(b)
}

func (s *SubagentScheduler) makeRelease(req AcquireRequest) func() {
	var once sync.Once
	return func() {
		once.Do(func() {
			s.mu.Lock()
			s.deactivateLocked(req)
			s.pumpWaitersLocked()
			s.mu.Unlock()
		})
	}
}

// parentWriteLabel names the claim a parent's own write tool holds.
const parentWriteLabel = "the main agent's write in progress"

// childWriteLabel names the claim a background sub-agent's write holds.
const childWriteLabel = "a background sub-agent's write in progress"

// canStartLocked answers whether the request may run, and when it may not, which
// constraint said so. The cause is a value rather than a sentence because two of
// them are answered by a setting and the third only by a path or an edge, and a
// reader cannot tell those apart from "queued".
func (s *SubagentScheduler) canStartLocked(req AcquireRequest) (bool, Held) {
	if s.maxTotal > 0 && s.activeTotal >= s.maxTotal {
		return false, Held{Cause: agentgraph.WaitSlots}
	}
	if !req.Writer {
		return true, Held{}
	}
	if s.maxWriters > 0 && s.activeWriters >= s.maxWriters {
		return false, Held{Cause: agentgraph.WaitWriters}
	}
	for _, active := range s.activeClaims {
		if active.paths.Overlaps(req.WritePaths) {
			return false, Held{
				Cause: agentgraph.WaitClaim, By: active.label,
				Whole: active.paths.WholeWorkspace && req.WritePaths.WholeWorkspace,
			}
		}
	}
	// A write the parent has in progress keeps the path to itself: a run that
	// starts now would prove nothing against the write that is already there.
	// Only a named path counts. A whole-workspace reservation is the parent
	// running a command whose targets cannot be read off it, and holding every
	// run behind it would queue the batch behind one shell call.
	for _, active := range s.parentClaims {
		if writesOverlap(active.paths, req.WritePaths) {
			return false, Held{
				Cause: agentgraph.WaitClaim, By: active.label,
				Whole: active.paths.WholeWorkspace && req.WritePaths.WholeWorkspace,
			}
		}
	}
	return true, Held{}
}

// waitDetailLocked renders a cause with the counts that produced it, for the one
// caller that reports rather than records: a nested acquire that failed fast.
func (s *SubagentScheduler) waitDetailLocked(cause agentgraph.WaitCause) string {
	switch cause {
	case agentgraph.WaitSlots:
		return fmt.Sprintf("total concurrency %d/%d", s.activeTotal, s.maxTotal)
	case agentgraph.WaitWriters:
		return fmt.Sprintf("writer concurrency %d/%d", s.activeWriters, s.maxWriters)
	default:
		return "write path conflict with a claim already held"
	}
}

func (s *SubagentScheduler) activateLocked(req AcquireRequest) {
	s.activeTotal++
	if req.Writer {
		s.activeWriters++
		if !req.WritePaths.Empty() {
			s.activeClaims = append(s.activeClaims, claim{paths: req.WritePaths, label: req.Label})
		}
	}
}

func (s *SubagentScheduler) deactivateLocked(req AcquireRequest) {
	if s.activeTotal > 0 {
		s.activeTotal--
	}
	if req.Writer {
		if s.activeWriters > 0 {
			s.activeWriters--
		}
		if !req.WritePaths.Empty() {
			s.activeClaims = removeClaim(s.activeClaims, req.WritePaths)
		}
	}
}

// pumpWaitersLocked hands freed capacity to the waiters that can use it,
// heaviest first. Arrival order alone puts the head of the longest chain
// behind leaves that unblock nothing, and that wait lands on the run's
// makespan one for one. Sorting in place is stable across pumps because a
// waiter's priority never changes, so equal weights keep arrival order.
func (s *SubagentScheduler) pumpWaitersLocked() {
	if len(s.waiters) == 0 {
		return
	}
	slices.SortStableFunc(s.waiters, func(a, b *schedulerWaiter) int {
		return cmp.Compare(b.req.Priority, a.req.Priority)
	})
	remaining := s.waiters[:0]
	for _, w := range s.waiters {
		if ok, _ := s.canStartLocked(w.req); ok {
			s.activateLocked(w.req)
			close(w.ready)
			continue
		}
		remaining = append(remaining, w)
	}
	s.waiters = remaining
}

func (s *SubagentScheduler) removeWaiterLocked(target *schedulerWaiter) {
	if len(s.waiters) == 0 {
		return
	}
	out := s.waiters[:0]
	for _, w := range s.waiters {
		if w == target {
			continue
		}
		out = append(out, w)
	}
	s.waiters = out
}

func removeClaim(claims []claim, target WritePathSet) []claim {
	for i, c := range claims {
		if writeClaimEqual(c.paths, target) {
			return append(claims[:i], claims[i+1:]...)
		}
	}
	return claims
}

func writeClaimEqual(a, b WritePathSet) bool {
	if a.WholeWorkspace != b.WholeWorkspace || a.Optimistic != b.Optimistic || a.WorkspaceRoot != b.WorkspaceRoot {
		return false
	}
	if len(a.Paths) != len(b.Paths) {
		return false
	}
	for i := range a.Paths {
		if a.Paths[i] != b.Paths[i] {
			return false
		}
	}
	return true
}
