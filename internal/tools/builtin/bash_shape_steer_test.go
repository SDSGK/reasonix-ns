package builtin

import (
	"strings"
	"testing"
)

// The host refuses a command shape before it runs it, and the model sees the
// reason only after the call it should not have made. The description states
// the shapes up front, so assert each one is named there: a steer that lost a
// shape is a shape the next run learns the hard way.
func TestBashDescriptionSteersTheRefusedCommandShapes(t *testing.T) {
	desc := (bash{}).Description()
	for _, want := range []string{
		// An inline interpreter carries code the host cannot audit.
		"python3 -c", "node -e", "awk '{...}'",
		// A check that shares a command with a writing step.
		"check", "&&", "two calls",
		// A recursive delete wants a literal path.
		"rm -rf", "literal path", "cd",
	} {
		if !strings.Contains(desc, want) {
			t.Errorf("bash description lacks %q\n%s", want, desc)
		}
	}
}

// The steer is one sentence per shape, not a paragraph: the description is
// paid by every session before it does anything.
func TestBashShapeSteerStaysShort(t *testing.T) {
	const limit = 900
	if len(bashShapeSteer) > limit {
		t.Errorf("bashShapeSteer is %d bytes, over the %d it may cost every session", len(bashShapeSteer), limit)
	}
}
