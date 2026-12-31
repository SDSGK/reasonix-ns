package tool

// QuickCommandStepSpec is one instruction in a saved workbench quick command:
// the shell line typed into the terminal, plus the optional port that marks
// the step done and the timeout fallback for long-running services.
type QuickCommandStepSpec struct {
	ID        string `json:"id"`
	Command   string `json:"command"`
	WaitPort  *int   `json:"waitPort,omitempty"`
	TimeoutMs int    `json:"timeoutMs"`
	OnTimeout string `json:"onTimeout"`
}

// QuickCommandSpec is a named, ordered sequence of instructions for one
// workspace, matching the shape the desktop window keeps in its quick-command
// store (and mirrors into the console store for the model).
type QuickCommandSpec struct {
	ID         string                 `json:"id"`
	Name       string                 `json:"name"`
	Steps      []QuickCommandStepSpec `json:"steps"`
	TerminalID string                 `json:"terminalId,omitempty"`
}

// QuickCommandBackend reads and writes one workspace's saved quick commands.
// Implemented by the console runtime in the frontend layer, which owns the
// synced quick-command store.
type QuickCommandBackend interface {
	QuickCommandList(root string) ([]QuickCommandSpec, error)
	QuickCommandSave(root string, cmds []QuickCommandSpec) error
}
