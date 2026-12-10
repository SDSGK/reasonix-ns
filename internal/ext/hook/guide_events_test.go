package hook_test

import (
	"os"
	"regexp"
	"strconv"
	"testing"

	"reasonix/internal/ext/hook"
)

// The guide skill says how many events a hook can fire on, in the sentence
// that leads the file. That number was eleven for a long time while the host
// carried fourteen, so a reader was told to expect less than there was.
var describedCount = regexp.MustCompile(`Hooks \((\d+) events`)

func TestTheGuideSkillCountsTheEventsTheHostHas(t *testing.T) {
	doc, err := os.ReadFile("../skill/builtincontent/reasonix-guide/SKILL.md")
	if err != nil {
		t.Fatal(err)
	}
	match := describedCount.FindStringSubmatch(string(doc))
	if match == nil {
		t.Fatal("the guide skill does not say how many events there are")
	}
	said, err := strconv.Atoi(match[1])
	if err != nil {
		t.Fatalf("the count is not a number: %q", match[1])
	}
	if said != len(hook.Events) {
		t.Fatalf("the guide skill says %d events, the host has %d", said, len(hook.Events))
	}
}
