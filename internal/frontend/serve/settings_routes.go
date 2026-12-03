package serve

import "net/http"

// registerSettingsRoutes mounts the endpoints that answer what this host is
// set up to do: which changed files the reader sees, and whether a project's
// own map goes in front of the model. Each is one switch, so they are
// registered together.
func (s *Server) registerSettingsRoutes(mux *http.ServeMux) {
	s.registerChangedFilesRoutes(mux)
	s.registerWikiSettingsRoutes(mux)
}
