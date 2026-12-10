package delegation

import (
	"reasonix/internal/contract/agentgraph"
	"reasonix/internal/contract/process"
)

// ProcessClass projects the run state onto the shared process vocabulary.
func (s RunState) ProcessClass() (process.Class, bool) {
	class, ok := s.ProcessClassWithCause("")
	return class, ok
}

// ProcessClassWithCause is the projection with the reason a waiting run
// waits for. The reason is what makes the wait legible: "no slot left" and
// "another writer holds the workspace" call for different patience, and a
// queued row that names neither tells the reader nothing about which.
func (s RunState) ProcessClassWithCause(cause string) (process.Class, bool) {
	switch s {
	case RunQueued:
		// A queued run is ready and waiting for a slot, so it is not running
		// and it has not failed: the shared vocabulary says exactly that.
		return process.Class{State: process.Queued, Cause: waitCause(cause)}, true
	case RunRunning:
		return process.Class{State: process.Running}, true
	case RunCompleted:
		return process.Class{State: process.Completed}, true
	case RunFailed:
		return process.Class{State: process.Failed}, true
	case RunCancelled:
		return process.Class{State: process.Stopped}, true
	case RunInterrupted:
		return process.Class{State: process.Interrupted}, true
	}
	return process.Class{}, false
}

// waitCause names what a queued run waits for, in the shared vocabulary.
func waitCause(cause string) process.Cause {
	switch cause {
	case string(agentgraph.WaitSlots):
		return process.CauseSlots
	case string(agentgraph.WaitWriters):
		return process.CauseWriters
	case string(agentgraph.WaitClaim):
		return process.CauseClaim
	}
	return process.CauseNone
}
