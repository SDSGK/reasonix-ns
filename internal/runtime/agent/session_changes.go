package agent

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"reasonix/internal/base/diff"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
)

// sessionChange is one file this conversation changed, and the net of it.
type sessionChange struct {
	Path    string    `json:"path"`
	Kind    diff.Kind `json:"kind"`
	Added   int       `json:"added"`
	Removed int       `json:"removed"`
	Diff    string    `json:"diff"`
	Binary  bool      `json:"binary"`
}

// sessionChanges tracks what a conversation changed in the workspace. It
// keeps the content of every file it touches, so the net of the conversation
// is known without asking the filesystem what it looks like now: a file
// edited five times is one change and not five. The tracker lives with the
// conversation, so a new one starts from nothing and counts only its own.
type sessionChanges struct {
	mu   sync.Mutex
	root string
	// baseline is the content of a path before this conversation first
	// touched it. A path missing from it was never read, and its first
	// capture is what decides whether it was created.
	baseline map[string]string
	// current is the content of a path as of the last capture.
	current map[string]string
	// seen records the paths whose baseline was already taken.
	seen map[string]bool
}

func newSessionChanges(root string) *sessionChanges {
	return &sessionChanges{
		root:     root,
		baseline: map[string]string{},
		current:  map[string]string{},
		seen:     map[string]bool{},
	}
}

// captureBaseline remembers what a path held before this conversation
// touched it. Only the first capture counts: a second capture of a path
// already seen would overwrite the baseline with content this conversation
// produced, and the net would come out empty.
func (s *sessionChanges) captureBaseline(paths []string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, path := range paths {
		path = strings.TrimSpace(path)
		if path == "" || s.seen[path] {
			continue
		}
		s.seen[path] = true
		content, ok := s.read(path)
		if !ok {
			content = ""
		}
		s.baseline[path] = content
	}
}

// markCreated marks paths this conversation created (they had no content at
// the start of the bash call) so summary() can report them as new files.
func (s *sessionChanges) markCreated(paths []string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, path := range paths {
		path = strings.TrimSpace(path)
		if path != "" && !s.seen[path] {
			s.seen[path] = true
			s.baseline[path] = ""
		}
	}
}

// captureCurrent remembers what a path holds now.
func (s *sessionChanges) captureCurrent(paths []string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, path := range paths {
		path = strings.TrimSpace(path)
		if path == "" {
			continue
		}
		content, ok := s.read(path)
		if !ok {
			content = ""
		}
		s.current[path] = content
	}
}

// summary returns what the conversation changed, one entry per file, in the
// order a reader expects: the files it touched, by path.
func (s *sessionChanges) summary() []sessionChange {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]sessionChange, 0, len(s.current))
	for path, cur := range s.current {
		base, seen := s.baseline[path]
		switch {
		case !seen:
			// Touched but never baselined: the capture order was wrong, and
			// guessing would count a change that may not be one.
			continue
		case cur == base:
			continue
		}
		kind := diff.Modify
		switch {
		case base == "" && cur != "":
			kind = diff.Create
		case base != "" && cur == "":
			kind = diff.Delete
		}
		change := diff.Build(path, base, cur, kind)
		out = append(out, sessionChange{
			Path: path, Kind: kind, Added: change.Added, Removed: change.Removed,
			Diff: change.Diff, Binary: change.Binary,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out
}

// observeDispatch records what a dispatched call wrote, so a delivery can say
// what it changed rather than only naming files. A call through a stable proxy
// resolves against the target the host recorded for it, with the arguments
// the proxy forwarded.
func (s *sessionChanges) observeDispatch(registry *tool.Registry, call provider.ToolCall, sink event.Sink) {
	if s == nil {
		return
	}
	t, ok := registry.Get(call.Name)
	if !ok {
		return
	}
	target, args := t, json.RawMessage(call.ExecutionArguments())
	if reader, proxy := t.(tool.TargetArgsReader); proxy && call.ResolvedName != "" {
		if resolved, found := registry.Get(call.ResolvedName); found {
			target, args = resolved, reader.TargetArgs(args)
		}
	}
	s.observeCall(target, args)
	s.publish(sink)
}

// observeCall records what a finished call wrote. The paths come from the
// tool itself, which is the only party that knows them: arguments are never
// read by key.
func (s *sessionChanges) observeCall(t tool.Tool, args json.RawMessage) {
	if s == nil || t == nil {
		return
	}
	wr, ok := t.(tool.WritePathResolver)
	if !ok {
		return
	}
	paths, err := wr.WritePaths(args)
	if err != nil || len(paths) == 0 {
		return
	}
	s.captureCurrent(paths)
}

// publish sends what the conversation has changed so far. A conversation that
// changed nothing says nothing: an empty list is not news.
func (s *sessionChanges) publish(sink event.Sink) {
	if s == nil || sink == nil {
		return
	}
	files := s.summary()
	if len(files) == 0 {
		return
	}
	out := &event.SessionChanges{}
	for _, f := range files {
		out.Files = append(out.Files, event.SessionChange{
			Path: f.Path, Kind: string(f.Kind), Added: f.Added, Removed: f.Removed,
			Diff: f.Diff, Binary: f.Binary,
		})
		out.Added += f.Added
		out.Removed += f.Removed
	}
	sink.Emit(event.Event{Kind: event.SessionChangesUpdated, SessionChanges: out})
}

// read reads a path under the conversation's workspace. A path that cannot be
// read reads as absent, which is what it is for the net: a file that is not
// there has no content to compare.
func (s *sessionChanges) read(path string) (string, bool) {
	full := path
	if !filepath.IsAbs(full) && s.root != "" {
		full = filepath.Join(s.root, path)
	}
	body, err := os.ReadFile(full)
	if err != nil {
		return "", false
	}
	return string(body), true
}
