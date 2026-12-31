package serve

import (
	"net/http"

	"reasonix/internal/session/control"
)

// attachmentsList answers what the workspace's paste store currently holds.
// A workspace with no store yet is an empty list, not an error: the manager
// surface shows its empty state from this answer alone.
func (s *Server) attachmentsList(w http.ResponseWriter, r *http.Request) {
	root, ok := s.readRoot(w, r.URL.Query().Get("root"))
	if !ok {
		return
	}
	writeJSON(w, map[string]any{"files": control.ListAttachmentFiles(root)})
}
