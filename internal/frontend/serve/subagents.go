package serve

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/delegation"
	"reasonix/internal/session/control"
)

const (
	// subagentPageMax bounds the messages one transcript read returns.
	subagentPageMax = 2000
)

func (s *Server) registerSubagentRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /subagents", s.subagentRuns)
	mux.HandleFunc("GET /subagents/{ref}/transcript", s.subagentTranscript)
	mux.HandleFunc("POST /subagents/{ref}/submit", s.subagentSubmit)
}

type subagentRunView struct {
	Ref  string `json:"ref"`
	Name string `json:"name"`
	// Label is what this run was asked to do, in the model's own words: it is
	// what tells two runs of the same skill apart.
	Label string `json:"label,omitempty"`
	// Task is the task the main session handed over, word for word. It is
	// the work the run was given; the label is only its first line.
	Task   string `json:"task,omitempty"`
	Kind   string `json:"kind"`
	Model  string `json:"model"`
	Effort string `json:"effort,omitempty"`
	State  string `json:"state"`
	// WaitCause names what a queued run waits for, so a reader can tell a run
	// that has no slot from one another writer holds the workspace.
	WaitCause string `json:"waitCause,omitempty"`
	// ParentCall is the transcript tool call that spawned the run.
	ParentCall string `json:"parentCall,omitempty"`
	StartedAt  int64  `json:"startedAt"` // unix milliseconds
	UpdatedAt  int64  `json:"updatedAt"`
	// Tokens is what the run's conversation weighed, estimated from the
	// transcript it kept. It is an estimate and not a bill; it is the same
	// measure for every run, so two sub-agents can be compared.
	Tokens int `json:"tokens,omitempty"`
}

type subagentTranscriptView struct {
	Run      subagentRunView  `json:"run"`
	Messages []historyMessage `json:"messages"`
	After    int              `json:"after"`
	Next     int              `json:"next"`
	Total    int              `json:"total"`
	Live     bool             `json:"live"`
}

// subagentContinueView is one continued turn: the answer the sub-agent gave
// and the files it touched on the way there. A message the session could not
// deliver yet carries no answer: it waits in the queue, and says so.
type subagentContinueView struct {
	Ref    string   `json:"ref"`
	Answer string   `json:"answer"`
	Read   []string `json:"read,omitempty"`
	Wrote  []string `json:"wrote,omitempty"`
	// Queued says the message waits in the session queue.
	Queued bool `json:"queued,omitempty"`
	// ItemID names the queue entry, so the waiting message can be taken back.
	ItemID string `json:"itemId,omitempty"`
}

func subagentRunOf(r delegation.RunInfo) subagentRunView {
	return subagentRunView{
		Ref: r.Ref, Name: r.Name, Label: r.Label, Task: r.Task, Kind: r.Kind, Model: r.Model, Effort: r.Effort, State: string(r.State), WaitCause: r.WaitCause, ParentCall: r.ParentToolCallID,
		StartedAt: r.StartedAt.UnixMilli(), UpdatedAt: r.UpdatedAt.UnixMilli(), Tokens: r.Tokens,
	}
}

func (s *Server) subagentRuns(w http.ResponseWriter, _ *http.Request) {
	runs, err := s.ctl().SubagentRuns()
	if err != nil {
		refuseSubagent(w, err)
		return
	}
	out := make([]subagentRunView, 0, len(runs))
	for _, r := range runs {
		out = append(out, subagentRunOf(r))
	}
	writeJSON(w, out)
}

// subagentTranscript reads one run's conversation a page at a time. The text
// leaves through the same credential masking a saved transcript goes through,
// and the indices are the run's own, so a reader pages by what it was told.
func (s *Server) subagentTranscript(w http.ResponseWriter, r *http.Request) {
	after, _ := strconv.Atoi(r.URL.Query().Get("after"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	after = max(after, 0)
	limit = min(max(limit, 0), subagentPageMax)
	page, err := s.ctl().SubagentTranscript(r.PathValue("ref"), after, limit)
	if err != nil {
		refuseSubagent(w, err)
		return
	}
	rows := historyMessages(provider.RedactMessages(page.Messages))
	shown := make([]historyMessage, 0, len(rows))
	for _, m := range rows {
		if m.Role == string(provider.RoleSystem) {
			continue
		}
		m.MsgIndex += page.After
		shown = append(shown, m)
	}
	writeJSON(w, subagentTranscriptView{Run: subagentRunOf(page.Info), Messages: shown, After: page.After, Next: page.Next, Total: page.Total, Live: page.Live})
}

// subagentSubmit sends one more message to a sub-agent run and waits for its
// answer. The run keeps its reference and its transcript, so the later answer
// is read from the same place the first one was read from — the parent
// session's read of that run sees it without asking again.
func (s *Server) subagentSubmit(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Input string `json:"input"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body); err != nil {
		refuse(w, http.StatusBadRequest, "subagent.bad_request", "body must be {input: string}", nil)
		return
	}
	turn, err := s.ctl().SubagentContinue(r.Context(), r.PathValue("ref"), body.Input)
	if err != nil {
		refuseSubagent(w, err)
		return
	}
	writeJSON(w, subagentContinueView{Ref: turn.Ref, Answer: turn.Answer, Read: turn.Read, Wrote: turn.Wrote, Queued: turn.Queued, ItemID: turn.ItemID})
}

func refuseSubagent(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, delegation.ErrSubagentNotFound):
		refuse(w, http.StatusNotFound, "subagent.not_found", err.Error(), nil)
	case errors.Is(err, delegation.ErrSubagentNotOwned):
		refuse(w, http.StatusForbidden, "subagent.not_owned", err.Error(), nil)
	case errors.Is(err, delegation.ErrSubagentFinished):
		// The run is over, so a message for it has nowhere to land. The
		// request was well formed: what refuses it is the run's state, which
		// is what a conflict is for.
		refuse(w, http.StatusConflict, "subagent.not_running", "that sub-agent run has finished and cannot be talked to", nil)
	case errors.Is(err, delegation.ErrSubagentBusy):
		busy(w, "subagent.busy", "that sub-agent run is being worked on right now", nil)
	case errors.Is(err, control.ErrTurnRunning):
		busy(w, "subagent.busy", "the session is busy — wait for the current turn to finish", nil)
	default:
		refuse(w, http.StatusInternalServerError, "subagent.read_failed", err.Error(), map[string]any{"detail": err.Error()})
	}
}
