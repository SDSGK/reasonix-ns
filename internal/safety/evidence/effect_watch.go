package evidence

import (
	"strings"
)

// EffectWatch answers one question per round: did anything happen that
// the host itself can observe. Issuing a call is not an effect — a
// command with new arguments that changes nothing and reads nothing
// answers no — so the judgement reads receipts, never what a call was
// named or what it printed.
type EffectWatch struct {
	checks map[string]bool
}

func NewEffectWatch() *EffectWatch {
	return &EffectWatch{checks: map[string]bool{}}
}

// RoundHadEffect folds one round's receipts in and reports whether any of them
// changed state, moved a check, took a task step or brought back a delegated
// result. A read is not among them.
func (w *EffectWatch) RoundHadEffect(receipts []Receipt) bool {
	if w == nil {
		return false
	}
	effect := false
	for _, r := range receipts {
		if w.receiptEffect(r) {
			effect = true
		}
	}
	return effect
}

func (w *EffectWatch) receiptEffect(r Receipt) bool {
	if !r.Success {
		return w.checkMoved(r)
	}
	switch {
	case r.Mutation || r.Write:
		return true
	case r.StepProof || r.TodoStep != nil:
		return true
	case r.ToolName == "spawn_agents":
		return true
	}
	return w.checkMoved(r)
}

// checkMoved reports a verification whose outcome differs from the last time
// the same check ran. A first run is a baseline, not a change.
func (w *EffectWatch) checkMoved(r Receipt) bool {
	command := strings.TrimSpace(r.Command)
	if command == "" || !IsDeliveryVerificationCommand(command) {
		return false
	}
	key, passed := VerificationIdentity(command), verificationPassed(r)
	was, seen := w.checks[key]
	w.checks[key] = passed
	return seen && was != passed
}
