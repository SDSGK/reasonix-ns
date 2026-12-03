package eventwire

import "reasonix/internal/contract/event"

// SessionChange is one file a conversation changed, and the net of it.
type SessionChange struct {
	Path    string `json:"path"`
	Kind    string `json:"kind"`
	Added   int    `json:"added"`
	Removed int    `json:"removed"`
	Diff    string `json:"diff,omitempty"`
	Binary  bool   `json:"binary,omitempty"`
}

// SessionChanges mirrors the kernel's account of what this conversation
// changed, so a frontend can show the net without reading the filesystem
// and without asking the workspace what it looks like now.
type SessionChanges struct {
	Files   []SessionChange `json:"files"`
	Added   int             `json:"added"`
	Removed int             `json:"removed"`
}

// ToWireSessionChanges converts the kernel's account into its wire form.
func ToWireSessionChanges(in *event.SessionChanges) *SessionChanges {
	if in == nil {
		return nil
	}
	out := &SessionChanges{Added: in.Added, Removed: in.Removed}
	for _, f := range in.Files {
		out.Files = append(out.Files, SessionChange{
			Path: f.Path, Kind: f.Kind, Added: f.Added, Removed: f.Removed,
			Diff: f.Diff, Binary: f.Binary,
		})
	}
	return out
}
