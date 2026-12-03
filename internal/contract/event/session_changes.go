package event

// SessionChange is one file a conversation changed, and the net of it.
type SessionChange struct {
	// Path is the file, relative to the conversation's workspace.
	Path string `json:"path"`
	// Kind is what happened to it: created, modified, or deleted.
	Kind string `json:"kind"`
	// Added and Removed are the lines the conversation added and removed.
	Added   int `json:"added"`
	Removed int `json:"removed"`
	// Diff is the unified diff between the file before the conversation
	// touched it and the file as it stands now. Empty for a binary file.
	Diff string `json:"diff,omitempty"`
	// Binary marks a file whose contents are not textual; its diff is empty.
	Binary bool `json:"binary,omitempty"`
}

// SessionChanges carries what a conversation has changed so far, and the net
// line counts across it. It is the conversation's own work rather than the
// workspace's whole history: a file edited five times is one change, and a
// conversation that changed nothing says so.
type SessionChanges struct {
	Files   []SessionChange `json:"files"`
	Added   int             `json:"added"`
	Removed int             `json:"removed"`
}
