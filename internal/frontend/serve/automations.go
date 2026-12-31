package serve

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"

	"reasonix/internal/frontend/schedulerun"
	"reasonix/internal/state/automation"
)

var autoRunner = &schedulerun.AutoRunner{Store: automation.Default}

func (s *Server) registerAutomationRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /automations", s.automations)
	mux.HandleFunc("POST /automations", s.createAutomation)
	mux.HandleFunc("POST /automations/{id}/update", s.updateAutomation)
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
	workspace, _ := automation.DefaultWorkspace()
	writeJSON(w, map[string]any{"tasks": tasks, "executions": runs, "count": len(tasks), "workspace": workspace})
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
	task, err := automation.Default.Add(body)
	if err != nil {
		refuse(w, http.StatusBadRequest, "automation.invalid", err.Error(), nil)
		return
	}
	writeJSON(w, task)
}

func (s *Server) updateAutomation(w http.ResponseWriter, r *http.Request) {
	if !s.grants.at(r).providerEdit {
		refuse(w, http.StatusForbidden, "automation.editing_disabled", "automations are not editable by this client", nil)
		return
	}
	var body automation.Task
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10)).Decode(&body); err != nil {
		badBody(w)
		return
	}
	task, err := automation.Default.Edit(r.PathValue("id"), body)
	if errors.Is(err, os.ErrNotExist) {
		refuse(w, http.StatusNotFound, "automation.not_found", "no such automation", nil)
		return
	}
	if err != nil {
		refuse(w, http.StatusBadRequest, "automation.invalid", err.Error(), nil)
		return
	}
	writeJSON(w, task)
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
