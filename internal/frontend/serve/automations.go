package serve

import (
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"reasonix/internal/frontend/automation"
	"reasonix/internal/frontend/schedulerun"
)

var autoRunner = &schedulerun.AutoRunner{Store: automation.Default}

func (s *Server) registerAutomationRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /automations", s.automations)
	mux.HandleFunc("POST /automations", s.createAutomation)
	mux.HandleFunc("POST /automations/{id}/toggle", s.toggleAutomation)
	mux.HandleFunc("POST /automations/{id}/delete", s.deleteAutomation)
	mux.HandleFunc("POST /automations/{id}/run", s.runAutomationNow)
}

func (s *Server) automations(w http.ResponseWriter, r *http.Request) {
	tasks, runs, err := automation.Default.List()
	if err != nil {
		saveFailed(w, http.StatusInternalServerError, "automation.read_failed", err)
		return
	}
	writeJSON(w, map[string]any{"tasks": tasks, "executions": runs, "count": len(tasks)})
}

func (s *Server) createAutomation(w http.ResponseWriter, r *http.Request) {
	if !s.grants.at(r).providerEdit {
		refuse(w, http.StatusForbidden, "automation.editing_disabled", "automations are not editable by this client", nil)
		return
	}
	var body automation.Task
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10)).Decode(&body); err != nil {
		badBody(w)
		return
	}
	if body.Repeat == "once" && body.AtUnix == 0 && body.Time != "" {
		if h, m, ok := parseAutomationClock(body.Time); ok {
			now := time.Now()
			at := time.Date(now.Year(), now.Month(), now.Day(), h, m, 0, 0, now.Location())
			if !at.After(now) {
				at = at.AddDate(0, 0, 1)
			}
			body.AtUnix = at.Unix()
		}
	}
	task, err := automation.Default.Add(body)
	if err != nil {
		refuse(w, http.StatusBadRequest, "automation.invalid", err.Error(), nil)
		return
	}
	writeJSON(w, task)
}

func parseAutomationClock(s string) (int, int, bool) {
	var h, m int
	if _, err := fmt.Sscanf(s, "%d:%d", &h, &m); err != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 0, 0, false
	}
	return h, m, true
}

func (s *Server) toggleAutomation(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Enabled *bool `json:"enabled"`
	}
	_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&body)
	id := r.PathValue("id")
	on := body.Enabled != nil && *body.Enabled
	if err := automation.Default.SetEnabled(id, on); err != nil {
		refuse(w, http.StatusNotFound, "automation.not_found", "no such automation", nil)
		return
	}
	s.automations(w, r)
}

func (s *Server) deleteAutomation(w http.ResponseWriter, r *http.Request) {
	if err := automation.Default.Delete(r.PathValue("id")); err != nil {
		refuse(w, http.StatusNotFound, "automation.not_found", "no such automation", nil)
		return
	}
	s.automations(w, r)
}

func (s *Server) runAutomationNow(w http.ResponseWriter, r *http.Request) {
	tasks, _, err := automation.Default.List()
	if err != nil {
		saveFailed(w, http.StatusInternalServerError, "automation.read_failed", err)
		return
	}
	for _, t := range tasks {
		if t.ID == r.PathValue("id") {
			go autoRunner.Run(r.Context(), t)
			w.WriteHeader(http.StatusAccepted)
			return
		}
	}
	refuse(w, http.StatusNotFound, "automation.not_found", "no such automation", nil)
}
