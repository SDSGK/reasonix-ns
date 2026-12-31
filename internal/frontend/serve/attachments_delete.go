package serve

import (
	"errors"
	"net/http"
	"os"

	"reasonix/internal/session/control"
)

// attachmentsDelete removes one saved attachment from the workspace's paste
// store at the person's request (the manager confirms before calling this).
func (s *Server) attachmentsDelete(w http.ResponseWriter, r *http.Request) {
	root, ok := s.readRoot(w, r.URL.Query().Get("root"))
	if !ok {
		return
	}
	name := r.URL.Query().Get("name")
	if err := control.DeleteAttachmentFile(root, name); err != nil {
		switch {
		case errors.Is(err, os.ErrNotExist):
			refuse(w, http.StatusNotFound, "attachment.not_found", "no such attachment", nil)
		case errors.Is(err, os.ErrInvalid):
			refuse(w, http.StatusBadRequest, "attachment.bad_name", "that name is not a stored attachment", nil)
		default:
			refuse(w, http.StatusInternalServerError, "attachment.delete_failed", err.Error(), nil)
		}
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
