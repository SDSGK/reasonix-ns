package delegation

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"unicode/utf8"

	"reasonix/internal/contract/event"
)

const (
	SpawnToolName    = "spawn_agents"
	maxSpawnTasks    = 8
	spawnTitleRunes  = 80
	spawnReadToolRef = "read_subagent_result"
	// spawnStatusRunning is what a dispatched task answers with: the run has
	// its reference and has not been asked anything yet.
	spawnStatusRunning = "running"
	spawnStatusDone    = "done"
)

// spawnPendingNote rides beside the references so a model that reads the
// result as an answer is told, in the result itself, that none exists yet.
const spawnPendingNote = "Every sub-agent above is still running; none of their answers are ready. " +
	"Keep working on what does not depend on them, then read each answer with " + spawnReadToolRef +
	" — pass wait_seconds so the call waits for the run instead of reading it again in a loop. " +
	"Do not conclude from a pending result."

type Spawner struct {
	runner *Runner
	// dispatched tracks the background runs this tool started, so a caller
	// that must know when the batch is over can wait for it.
	dispatched sync.WaitGroup
}

func NewSpawner(runner *Runner) *Spawner { return &Spawner{runner: runner} }

func (*Spawner) Name() string { return SpawnToolName }

func (*Spawner) Description() string {
	return "Start independent tasks in the background, each in its own fresh session that does not see this conversation, and return at once. A sub-agent has three tools: read_file, write_file and bash; in plan mode it can only read. Pass a JSON array of {title, task} objects — a map of named entries is not a list — each with a short title and a self-contained task. Optionally pass a context brief: what you already know and the sub-agent cannot see; every task in the call gets it. You get back a title, a reference and status \"running\" per task: no answer comes back here. Each sub-agent reports how it is doing and how it ended, and archives its full answer; read it later with " + spawnReadToolRef + " using the reference — pass wait_seconds so that call waits for the run to finish instead of reading it again in a loop. Do not conclude from a pending result — keep working on what does not depend on the sub-agents. Do not delegate reading a file you are about to edit: read it yourself. Use sub-agents for broad searches, for questions that need only a conclusion, and for independent work that can run at the same time. Sub-agents cannot start sub-agents."
}

func (*Spawner) Schema() json.RawMessage {
	return json.RawMessage(`{
"type":"object",
"properties":{
  "context":{"type":"string","description":"Optional brief of what the sub-agent cannot see: conclusions, file paths, ruled-out directions, acceptance criteria. Every task in the call gets it unless the task brings its own."},
  "tasks":{
    "type":"array",
    "minItems":1,
    "maxItems":8,
    "description":"Independent tasks to start in the background.",
    "items":{
      "type":"object",
      "properties":{
        "title":{"type":"string","description":"Short label for the task, shown to the user."},
        "task":{"type":"string","description":"What to find out. Be specific about the evidence or summary to return."},
        "context":{"type":"string","description":"Optional brief for this task only; it replaces the shared one."},
        "tools":{"type":"array","items":{"type":"string"},"description":"Optional narrowing of the sub-agent tools: any of read_file, write_file, bash."}
      },
      "required":["title","task"],
      "additionalProperties":false
    }
  }
},
"required":["tasks"],
"additionalProperties":false
}`)
}

func (*Spawner) ReadOnly() bool { return false }

func (*Spawner) PlanModeSafe() bool { return true }

func (*Spawner) CapabilityAliases() []string { return []string{"task:subagent"} }

func (*Spawner) ResolveProfile(args json.RawMessage) *event.Profile {
	var p struct {
		Tasks []json.RawMessage `json:"tasks"`
	}
	if err := json.Unmarshal(args, &p); err != nil || len(p.Tasks) == 0 {
		return &event.Profile{Name: SpawnToolName}
	}
	return &event.Profile{Name: SpawnToolName, Count: len(p.Tasks)}
}

type spawnTask struct {
	Title string `json:"title"`
	Task  string `json:"task"`
	// Context is this task's own brief; it replaces the call's shared one.
	Context string   `json:"context"`
	Tools   []string `json:"tools"`
}

// spawnResult is what one task answers with: its reference and where it
// stands. A dispatched run's answer, the files it touched and its error arrive
// later, on its own events and through read_subagent_result; only a
// conversation that persists nothing has nowhere else to put them.
type spawnResult struct {
	Title  string   `json:"title"`
	Ref    string   `json:"ref,omitempty"`
	Status string   `json:"status"`
	Answer string   `json:"answer,omitempty"`
	Read   []string `json:"read,omitempty"`
	Wrote  []string `json:"wrote,omitempty"`
	Error  string   `json:"error,omitempty"`
}

func (s *Spawner) Execute(ctx context.Context, args json.RawMessage) (string, error) {
	if s == nil || s.runner == nil {
		return "", fmt.Errorf("sub-agents are not available in this session")
	}
	var p struct {
		Context string      `json:"context"`
		Tasks   []spawnTask `json:"tasks"`
	}
	if err := json.Unmarshal(args, &p); err != nil {
		return "", fmt.Errorf("arguments must be {tasks: [{title, task}]}: %w", err)
	}
	if len(p.Tasks) == 0 {
		return "", fmt.Errorf("tasks must not be empty")
	}
	if len(p.Tasks) > maxSpawnTasks {
		return "", fmt.Errorf("at most %d tasks per call", maxSpawnTasks)
	}
	for i, t := range p.Tasks {
		if strings.TrimSpace(t.Task) == "" {
			return "", fmt.Errorf("task %d has no task text", i+1)
		}
	}
	// The shared brief is bounded once for the whole batch, so every child
	// in the call reads the same bytes.
	shared := boundedBrief(p.Context)
	if !s.runner.persists(ctx) {
		return s.runInPlace(ctx, p.Tasks, shared)
	}
	if s.runner.Life == nil {
		return "", fmt.Errorf("this session has no lifetime to run background sub-agents under")
	}
	started := make([]*StartedRun, 0, len(p.Tasks))
	results := make([]spawnResult, 0, len(p.Tasks))
	for i, t := range p.Tasks {
		title := truncateRunes(strings.TrimSpace(t.Title), spawnTitleRunes)
		run, err := s.runner.Begin(ctx, s.specFor(i, t, title, shared))
		if err != nil {
			// A batch is all or nothing: a task that cannot be opened leaves
			// nothing running, so the call says why instead of half-dispatching.
			for _, opened := range started {
				opened.Release()
			}
			return "", fmt.Errorf("task %d (%s): %w", i+1, title, err)
		}
		started = append(started, run)
		results = append(results, spawnResult{Title: title, Ref: run.Ref(), Status: spawnStatusRunning})
	}
	out, err := json.Marshal(map[string]any{"agents": results, "note": spawnPendingNote})
	if err != nil {
		for _, run := range started {
			run.Release()
		}
		return "", err
	}
	s.dispatch(started)
	return string(out), nil
}

// runInPlace runs the batch and answers with it. A conversation that persists
// nothing has no reference to hand back and no transcript to read later, so
// this result is the only place its answers can go.
func (s *Spawner) runInPlace(ctx context.Context, tasks []spawnTask, shared string) (string, error) {
	results := make([]spawnResult, len(tasks))
	var wg sync.WaitGroup
	for i, t := range tasks {
		wg.Go(func() {
			title := truncateRunes(strings.TrimSpace(t.Title), spawnTitleRunes)
			res := spawnResult{Title: title, Status: spawnStatusRunning}
			out, err := s.runner.Run(ctx, s.specFor(i, t, title, shared))
			res.Ref = out.Ref
			if err != nil {
				res.Error = err.Error()
				results[i] = res
				return
			}
			res.Status, res.Answer, res.Read, res.Wrote = spawnStatusDone, strings.TrimSpace(out.Answer), out.Read, out.Wrote
			results[i] = res
		})
	}
	wg.Wait()
	out, err := json.Marshal(map[string]any{"agents": results})
	if err != nil {
		return "", err
	}
	return string(out), nil
}

func (s *Spawner) specFor(index int, t spawnTask, title, shared string) RunSpec {
	brief := shared
	if strings.TrimSpace(t.Context) != "" {
		brief = t.Context
	}
	return RunSpec{Title: title, Task: t.Task, Kind: "task", Name: title,
		Label: event.TaskLabel("", t.Task), ContextBrief: brief, Tools: t.Tools, Index: index}
}

// dispatch hands the opened runs to the background: each one outlives this
// call, so the turn that started it can keep working and take a steer.
func (s *Spawner) dispatch(runs []*StartedRun) {
	for _, run := range runs {
		s.dispatched.Go(func() {
			s.runner.RunInBackground(run)
		})
	}
}

// AwaitDispatched blocks until every run this tool started has ended. The
// caller is the host closing out a batch it must not leave half-running.
func (s *Spawner) AwaitDispatched() {
	if s == nil {
		return
	}
	s.dispatched.Wait()
}

func truncateRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	runes := []rune(s)
	return string(runes[:n])
}
