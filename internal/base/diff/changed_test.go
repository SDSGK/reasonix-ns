package diff

import "testing"

// The line tallies cannot say whether a write changed the file: zero added and
// zero removed is also what a change with nothing to count looks like. The
// Changed flag carries that fact, and the diff's presence carries it onward.
func TestBuildChangedFlag(t *testing.T) {
	cases := []struct {
		name    string
		old     string
		new     string
		kind    Kind
		changed bool
	}{
		{"modify", "a\n", "b\n", Modify, true},
		{"same content", "a\n", "a\n", Modify, false},
		{"create", "", "a\nb\n", Create, true},
		{"empty create", "", "", Create, true},
		{"delete", "a\n", "", Delete, true},
		{"empty delete", "", "", Delete, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := Build("f.txt", tc.old, tc.new, tc.kind)
			if c.Changed != tc.changed {
				t.Fatalf("Changed = %v, want %v (%+v)", c.Changed, tc.changed, c)
			}
			if tc.changed && c.Diff == "" {
				t.Fatal("a change must leave the reader something to see")
			}
			if !tc.changed && c.Diff != "" {
				t.Fatalf("a write that changed nothing must leave the diff empty: %q", c.Diff)
			}
		})
	}
}

// A new file's lines are all added and none removed, whether the exact diff
// ran or the approximate tally stood in for it.
func TestBuildCreateCountsEveryWrittenLine(t *testing.T) {
	c := Build("new.txt", "", "one\ntwo\nthree\n", Create)
	if c.Added != 3 || c.Removed != 0 {
		t.Fatalf("added/removed = %d/%d, want 3/0", c.Added, c.Removed)
	}
	oldLines, _ := splitLines("")
	newLines, _ := splitLines("one\ntwo\nthree\n")
	added, removed := approxTally(oldLines, newLines)
	if added != 3 || removed != 0 {
		t.Fatalf("approxTally = +%d/-%d, want +3/-0", added, removed)
	}
}
