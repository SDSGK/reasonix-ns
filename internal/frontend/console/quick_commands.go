package console

import "path/filepath"

// This file mirrors the desktop's projectQuickCommands store so the model can
// read the quick commands a person configured. The commands still live in the
// browser's localStorage; the desktop syncs them here so a conversation can
// see them. Nothing here runs a command — it is read-only reference data for
// the model, which decides how to launch using the galaxy.

const quickCommandsFileName = "quick-commands.json"
const workspaceRootsFileName = "workspace-roots.json"

// QuickCommandStep is one instruction in a quick command.
type QuickCommandStep struct {
	ID        string `json:"id"`
	Command   string `json:"command"`
	WaitPort  *int   `json:"waitPort,omitempty"`
	TimeoutMs int    `json:"timeoutMs"`
	OnTimeout string `json:"onTimeout"`
}

// QuickCommand is a named, ordered sequence of instructions for one project.
type QuickCommand struct {
	ID         string             `json:"id"`
	Name       string             `json:"name"`
	Steps      []QuickCommandStep `json:"steps"`
	TerminalID string             `json:"terminalId,omitempty"`
}

// QuickCommandsPath is where the synced quick-command table lives.
func (s *Store) QuickCommandsPath() string { return filepath.Join(s.root, quickCommandsFileName) }

// LoadQuickCommands reads the synced table, keyed by workspace root. A missing
// file is an empty table, not an error.
func (s *Store) LoadQuickCommands() (map[string][]QuickCommand, error) {
	out := map[string][]QuickCommand{}
	if err := readJSONIfExists(s.QuickCommandsPath(), &out); err != nil {
		return out, err
	}
	if out == nil {
		out = map[string][]QuickCommand{}
	}
	return out, nil
}

// SaveQuickCommands atomically writes the synced table. The desktop is the
// only writer; this is the mirror the model reads.
func (s *Store) SaveQuickCommands(cmds map[string][]QuickCommand) error {
	if cmds == nil {
		cmds = map[string][]QuickCommand{}
	}
	return s.writeJSON(s.QuickCommandsPath(), cmds, "quick commands")
}

// WorkspaceRootsPath is where the synced list of Reasonix workspace roots lives.
func (s *Store) WorkspaceRootsPath() string { return filepath.Join(s.root, workspaceRootsFileName) }

// LoadWorkspaceRoots reads the synced workspace roots. A missing file is empty.
func (s *Store) LoadWorkspaceRoots() ([]string, error) {
	out := []string{}
	if err := readJSONIfExists(s.WorkspaceRootsPath(), &out); err != nil {
		return out, err
	}
	if out == nil {
		out = []string{}
	}
	return out, nil
}

// SaveWorkspaceRoots atomically writes the synced workspace root list.
func (s *Store) SaveWorkspaceRoots(roots []string) error {
	if roots == nil {
		roots = []string{}
	}
	return s.writeJSON(s.WorkspaceRootsPath(), roots, "workspace roots")
}
