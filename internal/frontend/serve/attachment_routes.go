package serve

import "net/http"

// registerAttachmentRoutes mounts the composer's paste store: JSON upload,
// streamed upload, and the workspace's saved attachment listing.
func (s *Server) registerAttachmentRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /attachments", s.attachments)
	mux.HandleFunc("POST /attachments/upload", s.attachmentUpload)
	mux.HandleFunc("GET /attachments/files", s.attachmentsList)
	mux.HandleFunc("DELETE /attachments/files", s.attachmentsDelete)
}
