package serve

import (
	"encoding/json"
	"net/http"

	"reasonix/internal/session/control"
)

func (s *Server) registerWikiSettingsRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /wiki-settings", s.wikiSettings)
	mux.HandleFunc("POST /wiki-settings", s.saveWikiSettings)
}

func (s *Server) wikiSettings(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, s.ctl().WikiSettings())
}

// saveWikiSettings persists the switch. It needs no rebuild: the session
// reads the new value on its next turn.
func (s *Server) saveWikiSettings(w http.ResponseWriter, r *http.Request) {
	var body control.WikiSettings
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body); err != nil {
		badBody(w)
		return
	}
	if err := s.ctl().SaveWikiSettings(body); err != nil {
		saveFailed(w, http.StatusInternalServerError, "wiki.save_failed", err)
		return
	}
	writeJSON(w, s.ctl().WikiSettings())
}
