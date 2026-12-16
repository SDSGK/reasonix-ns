package serve

import (
	"context"
	"net/http"
	"time"
)

// environment returns the startup detection the settings page shows. It is a
// read of the cache boot wrote, so what the page shows is what the model got.
func (s *Server) environment(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, s.ctl().EnvironmentProbe(r.Context(), false))
}

// reProbeEnvironment observes the machine again now and refreshes the same
// snapshot boot reads. It has its own deadline: the detection runs version
// commands, and a hung binary must not hang the settings page.
func (s *Server) reProbeEnvironment(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	writeJSON(w, s.ctl().EnvironmentProbe(ctx, true))
}
