// Package automation owns Studio's unattended scheduled conversations. Unlike
// the strictly read-only scheduler, a task here runs with the person's chosen
// permission posture and creates a new conversation in the Studio session tree
// on every trigger, so desktop and phone both see the run.
package automation

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"reasonix/internal/contract/config"
)

const (
	PermFull  = "yolo"
	PermAsk   = "ask"
	AutoFirst = "default-first"
	AutoStop  = "stop"
)

// Task is one scheduled unattended conversation.
type Task struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	Prompt     string    `json:"prompt"`
	Repeat     string    `json:"repeat"` // once, hourly, daily, weekly
	Time       string    `json:"time"`   // HH:MM in local time
	AtUnix     int64     `json:"atUnix,omitempty"`
	Scope      string    `json:"scope"` // workspace root; empty means the automation folder
	Permission string    `json:"permission"`
	Unattended string    `json:"unattended"`
	Group      string    `json:"group,omitempty"`
	Enabled    bool      `json:"enabled"`
	CreatedAt  time.Time `json:"createdAt"`
	LastRunAt  time.Time `json:"lastRunAt,omitzero"`
	RunCount   int       `json:"runCount,omitempty"`
}

// Execution is the durable record of one triggered run.
type Execution struct {
	ID          string    `json:"id"`
	TaskID      string    `json:"taskId"`
	TaskName    string    `json:"taskName"`
	SessionPath string    `json:"sessionPath,omitempty"`
	Status      string    `json:"status"` // running, succeeded, stopped, failed
	Summary     string    `json:"summary,omitempty"`
	StartedAt   time.Time `json:"startedAt"`
	EndedAt     time.Time `json:"endedAt,omitzero"`
}

type state struct {
	Tasks      []Task      `json:"tasks"`
	Executions []Execution `json:"executions"`
}

// Store is the on-disk state of tasks and their execution history.
type Store struct {
	mu   sync.Mutex
	path string
	st   state
}

func NewStore() *Store {
	return NewStoreAt(config.RootsForHome("").ScheduleDir())
}

// DefaultWorkspace is the folder an automation runs in when it names no
// project scope, created on demand so a runtime always has a real root.
func DefaultWorkspace() (string, error) {
	dir := config.RootsForHome("").AutomationDir()
	if strings.TrimSpace(dir) == "" {
		return "", fmt.Errorf("automation: the state directory is unknown")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	return dir, nil
}

// NewStoreAt opens a store under dir, so tests and callers can keep state out
// of the user's schedules directory.
func NewStoreAt(dir string) *Store {
	return &Store{path: filepath.Join(dir, "automation.json")}
}

func (s *Store) load() error {
	raw, err := os.ReadFile(s.path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, &s.st)
}

func (s *Store) save() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(s.st, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

// List returns a snapshot of tasks and executions, newest first.
func (s *Store) List() ([]Task, []Execution, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.load(); err != nil {
		return nil, nil, err
	}
	tasks := append([]Task{}, s.st.Tasks...)
	runs := append([]Execution{}, s.st.Executions...)
	for i, j := 0, len(runs)-1; i < j; i, j = i+1, j-1 {
		runs[i], runs[j] = runs[j], runs[i]
	}
	return tasks, runs, nil
}

// normalizeTask applies the defaults and validates the fields Add and Edit
// share. A once task with no AtUnix takes the next local occurrence of its
// clock time; other repeats do not keep a stale one-off timestamp.
func normalizeTask(t Task) (Task, error) {
	if strings.TrimSpace(t.Name) == "" || strings.TrimSpace(t.Prompt) == "" {
		return Task{}, fmt.Errorf("automation: name and prompt are required")
	}
	if t.Permission != PermAsk {
		t.Permission = PermFull
	}
	if t.Unattended != AutoStop {
		t.Unattended = AutoFirst
	}
	if t.Repeat == "" {
		t.Repeat = "daily"
	}
	switch t.Repeat {
	case "once", "hourly", "daily", "weekly":
	default:
		return Task{}, fmt.Errorf("automation: repeat must be once, hourly, daily or weekly, got %q", t.Repeat)
	}
	if t.Time == "" {
		t.Time = "09:00"
	}
	h, m, ok := parseClock(t.Time)
	if !ok {
		return Task{}, fmt.Errorf("automation: time must be HH:MM in 24-hour local time, got %q", t.Time)
	}
	if t.Repeat == "once" {
		if t.AtUnix == 0 {
			now := time.Now()
			at := time.Date(now.Year(), now.Month(), now.Day(), h, m, 0, 0, now.Location())
			if !at.After(now) {
				at = at.AddDate(0, 0, 1)
			}
			t.AtUnix = at.Unix()
		}
	} else {
		t.AtUnix = 0
	}
	return t, nil
}

// Add stores one new task with defaults applied. A once task with no AtUnix
// takes the next local occurrence of its clock time.
func (s *Store) Add(t Task) (Task, error) {
	var err error
	if t, err = normalizeTask(t); err != nil {
		return Task{}, err
	}
	t.ID = fmt.Sprintf("auto-%d", time.Now().UnixNano())
	t.Enabled = true
	t.CreatedAt = time.Now().UTC()
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.load(); err != nil {
		return Task{}, err
	}
	s.st.Tasks = append(s.st.Tasks, t)
	if err := s.save(); err != nil {
		return Task{}, err
	}
	return t, nil
}

// Edit replaces a task's editable fields, keeping its identity and run
// history. The fields are validated exactly as they are when the task is added.
func (s *Store) Edit(id string, next Task) (Task, error) {
	next, err := normalizeTask(next)
	if err != nil {
		return Task{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.load(); err != nil {
		return Task{}, err
	}
	for i := range s.st.Tasks {
		t := &s.st.Tasks[i]
		if t.ID != id {
			continue
		}
		t.Name, t.Prompt, t.Repeat, t.Time, t.AtUnix = next.Name, next.Prompt, next.Repeat, next.Time, next.AtUnix
		t.Scope, t.Permission, t.Unattended = next.Scope, next.Permission, next.Unattended
		if next.Group != "" {
			t.Group = next.Group
		}
		if err := s.save(); err != nil {
			return Task{}, err
		}
		return *t, nil
	}
	return Task{}, os.ErrNotExist
}

// Update changes one task's fields; an empty patch leaves it untouched.
func (s *Store) Update(id string, patch Task) (Task, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.load(); err != nil {
		return Task{}, err
	}
	for i := range s.st.Tasks {
		if s.st.Tasks[i].ID != id {
			continue
		}
		t := &s.st.Tasks[i]
		if patch.Name != "" {
			t.Name = patch.Name
		}
		if patch.Prompt != "" {
			t.Prompt = patch.Prompt
		}
		if patch.Repeat != "" {
			t.Repeat = patch.Repeat
		}
		if patch.Time != "" {
			t.Time = patch.Time
		}
		if patch.Scope != "" {
			t.Scope = patch.Scope
		}
		if patch.Permission != "" {
			t.Permission = patch.Permission
		}
		if patch.Unattended != "" {
			t.Unattended = patch.Unattended
		}
		if patch.Group != "" {
			t.Group = patch.Group
		}
		if err := s.save(); err != nil {
			return Task{}, err
		}
		return *t, nil
	}
	return Task{}, os.ErrNotExist
}

// SetEnabled toggles a task without deleting its history.
func (s *Store) SetEnabled(id string, on bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.load(); err != nil {
		return err
	}
	for i := range s.st.Tasks {
		if s.st.Tasks[i].ID == id {
			s.st.Tasks[i].Enabled = on
			return s.save()
		}
	}
	return os.ErrNotExist
}

// Delete removes a task and keeps its execution record.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.load(); err != nil {
		return err
	}
	kept := s.st.Tasks[:0]
	found := false
	for _, t := range s.st.Tasks {
		if t.ID == id {
			found = true
			continue
		}
		kept = append(kept, t)
	}
	if !found {
		return os.ErrNotExist
	}
	s.st.Tasks = kept
	return s.save()
}

// StartExecution appends a running record and stamps the task's last run.
func (s *Store) StartExecution(t Task) Execution {
	ex := Execution{
		ID:        fmt.Sprintf("run-%d", time.Now().UnixNano()),
		TaskID:    t.ID,
		TaskName:  t.Name,
		Status:    "running",
		StartedAt: time.Now().UTC(),
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.load(); err != nil {
		return ex
	}
	s.st.Executions = append(s.st.Executions, ex)
	if len(s.st.Executions) > 200 {
		s.st.Executions = s.st.Executions[len(s.st.Executions)-200:]
	}
	for i := range s.st.Tasks {
		if s.st.Tasks[i].ID == t.ID {
			s.st.Tasks[i].LastRunAt = ex.StartedAt
			s.st.Tasks[i].RunCount++
		}
	}
	_ = s.save()
	return ex
}

// FinishExecution settles one record with its session path and outcome.
func (s *Store) FinishExecution(id, status, summary, sessionPath string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.load(); err != nil {
		return
	}
	for i := range s.st.Executions {
		if s.st.Executions[i].ID != id {
			continue
		}
		s.st.Executions[i].Status = status
		s.st.Executions[i].Summary = summary
		s.st.Executions[i].SessionPath = sessionPath
		s.st.Executions[i].EndedAt = time.Now().UTC()
		_ = s.save()
		return
	}
}

// Default is the process-wide store shared by the HTTP API and the scheduler.
var Default = NewStore()
