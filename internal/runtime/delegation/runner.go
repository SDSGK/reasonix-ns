package delegation

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"reasonix/internal/contract/agentgraph"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/runtime/usecap"
	"reasonix/internal/runtime/writeclaim"
)

type RunnerOptions struct {
	Registry      *tool.Registry
	Provider      provider.Provider
	Price         *provider.Pricing
	ContextWindow int
	CapRuntime    *usecap.MCPCapabilityRuntime
	Store         *SubagentStore
	WorkspaceRoot string
	MaxDepth      int
	MaxSteps      int
	SystemPrompt  string
	Resolve       func(modelRef, effort string) (provider.Provider, *provider.Pricing, int, error)
	Identity      func(modelRef, effort string) (string, string)
	RunOptions    func(ctx context.Context, steps int, price *provider.Pricing, ctxWin, childDepth int) agent.Options
	// Life is the lifetime a background dispatch outlives the calling turn
	// under: the window's, never the turn's. A nil Life refuses background
	// dispatch, because nothing would be left to stop the work.
	Life context.Context
	// Scheduler bounds how many sub-agents run at once. A dispatched run holds
	// a slot for as long as it runs, so stacked batches queue rather than open
	// one provider request each.
	Scheduler *writeclaim.SubagentScheduler
	// OptimisticClaims makes a writer-capable child hold only the path it is
	// writing, not the whole workspace up front. False keeps the strict
	// behaviour: every writer claims the workspace, so writers run one by one.
	OptimisticClaims bool
}

type Runner struct {
	RunnerOptions
	// observerMu guards completionObserver: a runtime switch can replace the
	// serving controller while a background run is finishing, and the hand-off
	// must not race the notification.
	observerMu         sync.Mutex
	completionObserver CompletionObserver
	// steerers holds the live children this process is running, keyed by the
	// ref a parent uses to correct them (27.7 G-1). A run registers its child
	// when it starts and unregisters it when it ends.
	steerers *steererRegistry
}

func NewRunner(opts RunnerOptions) *Runner {
	return &Runner{RunnerOptions: opts, steerers: newSteererRegistry()}
}

// Steer corrects the live child named ref at its next tool boundary. It
// reports whether the message was taken: false means nothing is running under
// that ref right now, so the caller delivers another way (a new round). The
// guidance is never a cancel — the child keeps its run and its transcript.
func (r *Runner) Steer(ref, text string) bool {
	ref = strings.TrimSpace(ref)
	if r == nil || r.steerers == nil || ref == "" {
		return false
	}
	return r.steererRegistry().steer(ref, text)
}

func (r *Runner) steererRegistry() *steererRegistry {
	if r.steerers == nil {
		r.steerers = newSteererRegistry()
	}
	return r.steerers
}

func (r *Runner) SetCapabilityRuntime(rt *usecap.MCPCapabilityRuntime) {
	if r != nil {
		r.CapRuntime = rt
	}
}

type RunSpec struct {
	Title string
	Task  string
	Kind  string
	Name  string
	// Label is what the run was asked to do, in the model's own words. It is
	// what tells two runs of the same skill apart.
	Label        string
	SystemPrompt string
	// ContextBrief is what the parent already knows and the child cannot see:
	// confirmed conclusions, relevant files, ruled-out directions, acceptance
	// criteria — the parent's own summary, and it opens the run.
	ContextBrief string
	Tools        []string
	Model        string
	Effort       string
	MaxSteps     int
	Index        int
	ReadOnly     bool
	// Ref continues the run it names: the same reference, the same
	// transcript, one more turn. The child keeps the boundary, the tools and
	// the model its first round had, so a continuation can only narrow.
	Ref string
}

type RunOutput struct {
	Ref    string
	Answer string
	Read   []string
	Wrote  []string
}

func (r *Runner) steps(own int) int {
	steps := r.MaxSteps
	if steps > 0 {
		if steps /= 2; steps < 5 {
			steps = 5
		}
	}
	if own > 0 && (steps <= 0 || own < steps) {
		return own
	}
	return steps
}

func (r *Runner) runtimeFor(ctx context.Context, spec RunSpec) (provider.Provider, *provider.Pricing, int, string, string, error) {
	modelRef, effortRef := agent.VisionRefFor(ctx, spec.Model), agent.VisionEffortFor(ctx, spec.Model, spec.Effort)
	if modelRef == "" && effortRef == "" || r.Resolve == nil {
		return r.Provider, r.Price, r.ContextWindow, modelRef, effortRef, nil
	}
	prov, price, window, err := r.Resolve(modelRef, effortRef)
	if err != nil {
		return nil, nil, 0, "", "", err
	}
	return prov, price, window, modelRef, effortRef, nil
}

func (r *Runner) Run(ctx context.Context, spec RunSpec) (RunOutput, error) {
	started, err := r.Begin(ctx, spec)
	if err != nil {
		return RunOutput{}, err
	}
	return started.Run(ctx)
}

// StartedRun is a run whose reference, transcript and boundary are settled and
// whose work has not begun. The reference exists before the first provider
// request, so a caller can hand it back at once and run the work on another
// lifetime. Call Release exactly once, whether or not Run is ever called.
type StartedRun struct {
	runner *Runner
	spec   RunSpec
	// readOnly is the boundary the run was opened under; it is also what says
	// whether the run competes for a writer slot.
	readOnly bool
	run      *SubagentRun
	prov     provider.Provider
	subReg   *tool.Registry
	opts     agent.Options
	sink     *childEvents
	// ctx carries everything the parent turn put on its context — session,
	// call, plan mode, images, root budget — and none of its cancellation.
	ctx     context.Context
	release sync.Once
	// steerSlot is the live-child handle bound when the run was opened. It is
	// unbound exactly once in Release, whether the run reached the provider or
	// was abandoned before it started.
	steerSlot *steerSlot
}

// Ref is the reference the parent reads the answer from.
func (s *StartedRun) Ref() string {
	if s == nil || s.run == nil {
		return ""
	}
	return s.run.Ref
}

// Release gives the run back to the store. It is safe to call more than once.
func (s *StartedRun) Release() {
	if s == nil {
		return
	}
	s.release.Do(func() {
		if s.run != nil {
			s.run.Release()
		}
		if s.steerSlot != nil && s.runner != nil {
			s.runner.steererRegistry().unbind(s.Ref(), s.steerSlot)
		}
	})
}

// Begin opens the run spec names: the reference, the transcript and the
// boundary are settled, and nothing has been asked of the provider yet.
func (r *Runner) Begin(ctx context.Context, spec RunSpec) (*StartedRun, error) {
	if strings.TrimSpace(spec.Task) == "" {
		return nil, fmt.Errorf("task is required")
	}
	childDepth := agent.SubagentDepth(ctx) + 1
	if childDepth > r.MaxDepth {
		return nil, fmt.Errorf("sub-agents cannot start more sub-agents here (max_subagent_depth=%d)", r.MaxDepth)
	}
	ctx = agent.BindTaskImages(ctx, spec.Task)

	// A continuation keeps the run it names: the same reference, the same
	// transcript, and the boundary the first round ran under. The reference
	// is what the parent session already holds, so the later answer is read
	// from the same place the first one was.
	var cont *SubagentRun
	readOnly := spec.ReadOnly || agent.PlanModeFromContext(ctx)
	tools := spec.Tools
	if spec.Ref != "" {
		resumed, err := r.Store.PrepareContinuation(spec.Ref, agent.ParentSession(ctx), r.WorkspaceRoot)
		if err != nil {
			return nil, err
		}
		cont = resumed
		// The boundary the first round ran under, and the parent's mode now:
		// a continuation may narrow what its own transcript allowed, never
		// widen it.
		readOnly = resumed.Meta.ReadOnly || agent.PlanModeFromContext(ctx)
		tools = resumed.Meta.Tools
		spec.Model, spec.Effort = resumed.Meta.Model, resumed.Meta.Effort
	}

	prov, price, window, modelRef, effortRef, err := r.runtimeFor(ctx, spec)
	if err != nil && spec.Ref != "" {
		// The model the first round ran under may be gone; the conversation
		// continues on the provider the parent is using now.
		spec.Model, spec.Effort = "", ""
		prov, price, window, modelRef, effortRef, err = r.runtimeFor(ctx, spec)
	}
	if err != nil {
		if cont != nil {
			cont.Release()
		}
		return nil, fmt.Errorf("sub-agent model: %w", err)
	}
	var subReg *tool.Registry
	if readOnly {
		if len(tools) == 0 {
			tools = subagentBaseTools
		} else {
			tools = withSearchTools(tools)
		}
		subReg = agent.ReadOnlySubagentToolRegistryForDepthWithRuntime(r.Registry, tools, childDepth, r.MaxDepth, r.CapRuntime)
	} else {
		tools = baseTools(tools)
		subReg = agent.SubagentToolRegistryForDepthWithRuntime(r.Registry, tools, childDepth, r.MaxDepth, r.CapRuntime)
	}
	if subReg.Len() == 0 {
		if cont != nil {
			cont.Release()
		}
		return nil, fmt.Errorf("sub-agent has no tools available")
	}
	system := firstNonEmpty(spec.SystemPrompt, r.SystemPrompt)
	system = agent.ChildCompositionPrompt(ctx, system)
	// The search tools and the shell disagree about the paths the ignore
	// rules exclude, so the child is told which of the two answers to
	// believe before it reads one.
	system = withSearchScope(system, subReg)
	// The brief rides at the end of the prompt: the bytes before it are
	// what a child without a brief gets, so the cacheable prefix does not
	// move.
	system = withBrief(system, spec.ContextBrief)
	var run *SubagentRun
	if cont != nil {
		run = cont
	} else {
		run, err = r.prepare(ctx, spec, system, subReg, modelRef, effortRef, readOnly, tools)
	}
	if err != nil {
		return nil, err
	}
	started := &StartedRun{runner: r, spec: spec, readOnly: readOnly, run: run, prov: prov, subReg: subReg, ctx: ctx}
	if err := agent.BindChildComposition(ctx, run.Session, false); err != nil {
		started.Release()
		return nil, err
	}
	if err := r.Store.MarkRunning(run); err != nil {
		started.Release()
		return nil, err
	}
	opts := r.RunOptions(ctx, r.steps(spec.MaxSteps), price, window, childDepth)
	if r.Identity != nil {
		opts.ModelRef, _ = r.Identity(modelRef, effortRef)
	}
	// A parent holding this run's ref can correct it while it works. Bind the
	// slot now that the ref is settled, and wrap OnStart so that when the child
	// is built its live Steerer lands in the slot. Any OnStart the run options
	// already carried still runs; the guidance rides the child's next tool
	// boundary, its existing steer semantics — no cancellation is involved.
	// An ephemeral run has no ref a parent could name, so it gets no slot.
	if ref := run.Ref; ref != "" {
		slot := r.steererRegistry().bind(ref)
		started.steerSlot = slot
		priorOnStart := opts.OnStart
		opts.OnStart = func(st agent.Steerer) {
			slot.set(st)
			if priorOnStart != nil {
				priorOnStart(st)
			}
		}
	}
	started.opts = opts
	// The child's live preview: the parent sees the phase it is in and the
	// thinking it produces, and how it ended when it ends.
	parentID, parent, _, _ := agent.CallContext(ctx)
	started.sink = childSink(agent.ParentSession(ctx), parentID, spec.Index, parent, &event.Profile{Model: modelRef, Effort: effortRef})
	return started, nil
}

// Run executes the prepared run under ctx and stores its outcome. It returns
// the answer, and it releases the run whatever happens.
func (s *StartedRun) Run(ctx context.Context) (RunOutput, error) {
	if s == nil || s.run == nil {
		return RunOutput{}, fmt.Errorf("sub-agent run is required")
	}
	defer s.Release()
	s.sink.progress.notePhase(childPhaseRunning)
	startedAt := time.Now()
	childCtx := agent.WithUserImages(ctx, agent.SubagentImageCandidates(s.ctx))
	// The grant carries what this run may write, so a write it makes can be
	// fenced against the writes another run is making. Without it a run under
	// an optimistic claim would hold nothing and collide with nothing.
	if !s.readOnly {
		childCtx = writeclaim.WithGrant(childCtx, writeclaim.NewWriteGrant(s.runner.writeClaimFor(s)))
	}
	runChild := agent.RunSubAgentWithSession
	if s.readOnly {
		runChild = agent.RunReadOnlySubAgentWithSession
	}
	answer, err := runChild(childCtx, s.prov, s.subReg, s.run.Session, agent.SubagentImageNote(s.ctx)+s.spec.Task, s.opts, s.sink)
	if err != nil {
		// A child that was cancelled upstream did not fail: the provider's
		// last error says what the provider answered, not why the run
		// stopped.
		phase := childPhaseFailed
		if ctx.Err() != nil {
			phase = childPhaseCancelled
		}
		s.sink.progress.finish(phase, time.Since(startedAt))
		return RunOutput{Ref: s.run.Ref}, joinErr(err, s.runner.Store.SaveFailed(s.run))
	}
	s.sink.progress.finish(childPhaseCompleted, time.Since(startedAt))
	if err := s.runner.Store.SaveCompleted(s.run); err != nil {
		return RunOutput{Ref: s.run.Ref, Answer: answer}, err
	}
	read, wrote := touchedPaths(s.run.Session.Snapshot())
	return RunOutput{Ref: s.run.Ref, Answer: answer, Read: read, Wrote: wrote}, nil
}

// RunInBackground executes a prepared run on the session lifetime: the calling
// turn ending does not stop it, and closing the window does. It holds a
// concurrency slot for as long as it runs.
func (r *Runner) RunInBackground(run *StartedRun) {
	if run == nil {
		return
	}
	// WithoutCancel keeps every value the parent turn put on its context — the
	// session, the call, plan mode, the root budget — and drops its
	// cancellation, which is what a turn ending would otherwise carry.
	ctx, cancel := context.WithCancel(context.WithoutCancel(run.ctx))
	defer cancel()
	if r.Life != nil {
		stop := context.AfterFunc(r.Life, cancel)
		defer stop()
	}

	run.sink.progress.notePhase(childPhaseDispatched)
	release, err := r.Scheduler.Acquire(ctx, writeclaim.AcquireRequest{
		Writer:     !run.readOnly,
		WritePaths: r.writeClaimFor(run),
		Label:      run.spec.Title,
		OnQueued: func(held writeclaim.Held) error {
			// The run is waiting, and what waits it is named: a reader who
			// cannot tell "no slot left" from "another writer holds the
			// workspace" cannot tell what to wait for.
			cause := string(held.Cause)
			r.Store.MarkQueued(run.Ref(), cause)
			run.sink.progress.notePhase(queuedPhase(held))
			return nil
		},
	})
	if err != nil {
		run.abandon()
		return
	}
	defer release()
	// It has its slot now, so it is working rather than waiting.
	r.Store.ClearQueued(run.Ref())
	// The run records its own outcome and failure in the store, which is where
	// a reader finds it. But a run that outlives its turn must also tell the
	// parent it finished, so the host can wake the right conversation — a
	// refused switch mid-turn means the user would otherwise never learn the
	// work is done. The observer is optional; with none the old behaviour
	// (store only, no wake) is preserved.
	_, runErr := run.Run(ctx)
	r.observeCompletion(run, runErr, ctx)
}

// queuedPhase names what a waiting run waits for. The reason is what a reader
// needs: "no slot left" and "another writer has the workspace" call for
// different patience, and one word for both tells them nothing.
func queuedPhase(held writeclaim.Held) string {
	switch held.Cause {
	case agentgraph.WaitSlots:
		return childPhaseQueuedSlots
	case agentgraph.WaitWriters:
		return childPhaseQueuedWriters
	case agentgraph.WaitClaim:
		return childPhaseQueuedClaim
	}
	return childPhaseQueued
}

// writeClaimFor is what a dispatched run may write. A spawn task cannot declare
// paths, so a writer claims the whole workspace — that keeps it off the paths
// the parent writes. Under optimistic claims it reserves nothing up front and
// each write takes its own path; the run's scope stays whole-workspace because
// that is what the run may write at all and what the audit compares it against.
func (r *Runner) writeClaimFor(run *StartedRun) writeclaim.WritePathSet {
	if run.readOnly {
		return writeclaim.WritePathSet{}
	}
	claim, err := writeclaim.WholeWorkspaceWriteClaim(r.WorkspaceRoot)
	if err != nil {
		return writeclaim.WritePathSet{}
	}
	if r.OptimisticClaims {
		claim.Optimistic = true
	}
	return claim
}

// abandon ends a run that never reached the provider: the slot it waited for
// was never granted, so the record says it failed and the parent is told.
func (s *StartedRun) abandon() {
	s.sink.progress.finish(childPhaseCancelled, 0)
	_ = s.runner.Store.SaveFailed(s.run)
	s.Release()
}

// Continue runs one more turn of the run ref names: the same transcript, the
// same boundary the first round ran under, one more answer. The run keeps its
// reference, so the parent session reads the later answer where the first
// was read from. Only a run that is still working can be continued.
func (r *Runner) Continue(ctx context.Context, ref, task string) (RunOutput, error) {
	return r.Run(ctx, RunSpec{Task: task, Kind: "task", Name: ref, Ref: ref})
}

// persists reports whether a run opened under ctx gets a reference and a
// transcript. It is the one answer to that question: prepare falls back to an
// ephemeral run on the same condition, and a caller asks it to tell a run it
// can read later from one whose answer has nowhere else to go.
func (r *Runner) persists(ctx context.Context) bool {
	return r.Store != nil && strings.TrimSpace(agent.ParentSession(ctx)) != ""
}

func (r *Runner) prepare(ctx context.Context, spec RunSpec, system string, subReg *tool.Registry, modelRef, effortRef string, readOnly bool, tools []string) (*SubagentRun, error) {
	if !r.persists(ctx) {
		return EphemeralSubagentRun(system), nil
	}
	parentSession := strings.TrimSpace(agent.ParentSession(ctx))
	parentID, _, _, _ := agent.CallContext(ctx)
	model, effort := modelRef, effortRef
	if r.Identity != nil {
		model, effort = r.Identity(modelRef, effortRef)
	}
	return r.Store.PrepareFresh(SubagentSpec{
		Kind:  firstNonEmpty(spec.Kind, "task"),
		Name:  firstNonEmpty(spec.Name, spec.Title, "task"),
		Label: strings.TrimSpace(spec.Label),
		// The task the parent handed over, kept in the record so a reader of
		// the run sees the work rather than the words that asked for it.
		Task:             spec.Task,
		ContextBrief:     spec.ContextBrief,
		WorkspaceRoot:    r.WorkspaceRoot,
		ParentSession:    parentSession,
		ParentToolCallID: parentID,
		ParentTurn:       TurnIdentity(ctx),
		SystemPrompt:     system,
		ExecutionID:      executionFor(parentID, spec.Index),
		Registry:         subReg,
		ToolContext:      childToolIdentityContext(ctx),
		Model:            model,
		Effort:           effort,
		ReadOnly:         readOnly,
		Tools:            append([]string(nil), tools...),
	})
}

// subagentSearchTools are the tools a child reaches no matter how the parent
// narrowed its tools: they only read, and the parent's own surface keeps them
// behind use_capability.
var subagentSearchTools = []string{"grep", "glob", "ls"}

// subagentBaseTools are the tools a child runs with when the parent names
// none: the three it acts through, plus the search tools.
var subagentBaseTools = slices.Concat([]string{"read_file", "write_file", "bash"}, subagentSearchTools)

// baseTools is the tool list a writing child runs with: the base tools the
// parent's narrowing kept, plus the search tools every child carries.
func baseTools(allowed []string) []string {
	if len(allowed) == 0 {
		return slices.Clone(subagentBaseTools)
	}
	var out []string
	for _, name := range subagentBaseTools {
		if slices.Contains(allowed, name) {
			out = append(out, name)
		}
	}
	return withSearchTools(out)
}

// withSearchTools adds the search tools a child always carries to a tool list
// that left them out.
func withSearchTools(names []string) []string {
	out := slices.Clone(names)
	for _, name := range subagentSearchTools {
		if !slices.Contains(out, name) {
			out = append(out, name)
		}
	}
	return out
}

// searchScopeNote tells the child which of two answers to believe: grep reads
// the tracked tree first and only searches the paths the ignore rules exclude
// when nothing matched there, so an excluded file can be missing from its
// answer while another tool still reads it.
const searchScopeNote = "Search scope: grep honors the repository's ignore rules and only searches the paths they exclude when the tracked tree has no match, so a file those rules exclude can be missing from its answer while other tools still read it. When two of them disagree about a file, the file exists: read it instead of concluding it is absent."

// withSearchScope appends the search-scope note to a child's prompt, but only
// when the child holds grep: the note compares two answers, and a child with
// one of them has nothing to compare.
func withSearchScope(system string, reg *tool.Registry) string {
	if reg == nil {
		return system
	}
	if _, ok := reg.Get("grep"); !ok {
		return system
	}
	if system == "" {
		return searchScopeNote
	}
	return system + "\n\n" + searchScopeNote
}

func executionFor(parentID string, index int) string {
	if parentID == "" {
		return "exec-" + strconv.Itoa(index)
	}
	return parentID + "/" + strconv.Itoa(index)
}

func joinErr(err, other error) error {
	if other == nil {
		return err
	}
	return errors.Join(err, other)
}

type childEvents struct {
	event.AuditForwarder
	parentID string
	prefix   string
	parent   event.Sink
	// progress is the child's live preview: the phase it is in and the
	// thinking it has produced. It is a pointer because the preview keeps
	// state that only the child owns.
	progress *childProgress
}

func childSink(sessionID, parentID string, index int, parent event.Sink, profile *event.Profile) *childEvents {
	if parent == nil {
		parent = event.Discard
	}
	prefix := parentID + "/" + strconv.Itoa(index)
	return &childEvents{
		AuditForwarder: event.AuditForwarder{Inner: parent},
		parentID:       parentID,
		prefix:         prefix,
		parent:         parent,
		progress:       newChildProgress(sessionID, parentID, prefix, parent, profile),
	}
}

func (s *childEvents) Emit(e event.Event) {
	switch e.Kind {
	case event.ToolDispatch, event.ToolResult, event.ToolProgress:
		e.Tool.ParentID = s.parentID
		e.Tool.ID = namespaceToolID(s.prefix, e.Tool.ID)
		e.Source = event.UsageSourceSubagent
		s.parent.Emit(e)
		// A child's own tools are its work: the parent sees the phase move,
		// not the tool's own card.
		switch e.Kind {
		case event.ToolDispatch:
			s.progress.notePhase(childPhaseTool)
		case event.ToolResult:
			s.progress.notePhase(childPhaseRunning)
		}
	case event.Usage:
		if e.UsageSource == "" {
			e.UsageSource = event.UsageSourceSubagent
		}
		s.parent.Emit(e)
	case event.Reasoning:
		// The child's thinking is converted, never forwarded: the parent would
		// read it as its own.
		s.progress.notePhase(childPhaseReasoning)
		s.progress.noteDelta(event.SubagentProgressReasoningName, e.Text)
	case event.Text:
		s.progress.notePhase(childPhaseResponding)
		s.progress.noteDelta(event.SubagentProgressTextName, e.Text)
	case event.Retrying:
		// The provider is retrying: the parent would otherwise see nothing
		// at all and read the wait as a hang.
		s.progress.notePhase(childPhaseRetrying)
		// The phase says the child is retrying; the event says which attempt
		// of how many, and why. The parent already renders that, so the
		// child's wait is drawn by the same hand as the parent's own.
		s.parent.Emit(e)
	}
}
