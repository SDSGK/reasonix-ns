package config

import (
	"encoding/json"
	"os"
	"slices"
	"testing"
)

// The file the window reads and the vendors the presets declare have to be
// the same list: a vendor the kernel serves but the window does not know
// draws no mark, and a mark for a vendor the kernel does not serve is never
// drawn.
func TestTheVendorFileNamesEveryVendorThePresetsDeclare(t *testing.T) {
	declared := DeclaredVendorSlugs()
	if len(declared) == 0 {
		t.Fatal("the presets declare no vendors")
	}
	fromFile := VendorSlugs()
	for _, vendor := range declared {
		if !slices.Contains(fromFile, vendor) {
			t.Errorf("the file does not name %q", vendor)
		}
	}
	for _, vendor := range fromFile {
		if !slices.Contains(declared, vendor) {
			t.Errorf("the file names %q, which no preset declares", vendor)
		}
	}
	if len(fromFile) != len(declared) {
		t.Fatalf("the file names %d vendors, the presets declare %d", len(fromFile), len(declared))
	}
}

// A vendor named twice would be drawn twice.
func TestNoVendorIsNamedTwice(t *testing.T) {
	seen := map[string]bool{}
	for _, vendor := range VendorSlugs() {
		if seen[vendor] {
			t.Errorf("vendor %q is named twice", vendor)
		}
		seen[vendor] = true
	}
}

// The file is read from disk as well, so a malformed one is caught here.
func TestTheVendorFileIsWellFormed(t *testing.T) {
	data, err := os.ReadFile("vendor_slugs.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc vendorSlugsDoc
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("the file is not the shape the reader expects: %v", err)
	}
	if len(doc.Vendors) == 0 {
		t.Fatal("the file names no vendors")
	}
}
