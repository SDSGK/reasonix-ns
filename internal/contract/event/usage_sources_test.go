package event

import (
	"encoding/json"
	"os"
	"slices"
	"testing"
)

// usageSources lists every source a request can be billed to, in the order the
// file carries them.
func usageSources() []string {
	var doc usageSourcesDoc
	if err := json.Unmarshal(usageSourcesJSON, &doc); err != nil {
		return nil
	}
	return doc.Sources
}

// The file the window reads and the list the kernel bills to have to be the
// same list: a source the kernel bills and the window cannot name is spent
// money with nothing to show for it.
func TestTheUsageSourceFileNamesEverySourceTheKernelBillsTo(t *testing.T) {
	fromFile := usageSources()
	if len(fromFile) == 0 {
		t.Fatal("the file names no sources")
	}
	for _, name := range usageSourceNames {
		if !slices.Contains(fromFile, name) {
			t.Errorf("the file does not name %q", name)
		}
	}
	for _, name := range fromFile {
		if !slices.Contains(usageSourceNames, name) {
			t.Errorf("the file names %q, which the kernel does not bill to", name)
		}
	}
	if len(fromFile) != len(usageSourceNames) {
		t.Fatalf("the file names %d sources, the kernel bills to %d", len(fromFile), len(usageSourceNames))
	}
}

// A source named twice would be counted twice in a bill.
func TestNoUsageSourceIsNamedTwice(t *testing.T) {
	seen := map[string]bool{}
	for _, name := range usageSources() {
		if seen[name] {
			t.Errorf("source %q is named twice", name)
		}
		seen[name] = true
	}
}

// The file is read from disk as well, so a malformed one is caught here and
// not by a window that cannot show anything.
func TestTheUsageSourceFileIsWellFormed(t *testing.T) {
	data, err := os.ReadFile("usage_sources.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc usageSourcesDoc
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("the file is not the shape the reader expects: %v", err)
	}
	if len(doc.Sources) == 0 {
		t.Fatal("the file names no sources")
	}
}
