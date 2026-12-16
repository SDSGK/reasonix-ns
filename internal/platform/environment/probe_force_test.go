package environment

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
)

// A forced re-probe is what the settings page's "re-probe" button calls: it
// must observe the machine as it is now, then refresh the same cache key so
// the next boot reads the new answer. A normal read in between still comes
// from the cache, which is the whole point of keeping the prompt prefix still.
func TestForceReProbeReadsFreshAndWritesBack(t *testing.T) {
	resetProbeCacheForTest(t, time.Unix(3000, 0))
	dir := testenv.TempDir(t)
	tool := filepath.Join(dir, "forcetool")
	writeProbeTool(t, tool, "v1")
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	cmd := []string{"forcetool --version"}
	opts := ProbeOptions{SnapshotDir: testenv.TempDir(t)}
	key := probeFingerprint(cmd, opts)

	first := RunProbesWithOptions(context.Background(), cmd, opts)
	if len(first) != 1 || first[0].Output != "v1" {
		t.Fatalf("first probe = %+v, want v1", first)
	}

	// Change what the binary prints. A cached read must still say v1.
	writeProbeTool(t, tool, "v2")
	cached := RunProbesWithOptions(context.Background(), cmd, opts)
	if len(cached) != 1 || cached[0].Output != "v1" {
		t.Fatalf("cached probe = %+v, want the cached v1", cached)
	}

	// Force observes v2 and writes it under the same key.
	forced := RunProbesWithOptions(context.Background(), cmd, ProbeOptions{SnapshotDir: opts.SnapshotDir, Force: true})
	if len(forced) != 1 || forced[0].Output != "v2" {
		t.Fatalf("forced probe = %+v, want the fresh v2", forced)
	}
	if probeFingerprint(cmd, ProbeOptions{SnapshotDir: opts.SnapshotDir, Force: true}) != key {
		t.Fatal("Force changed the cache key, so a re-probe would not refresh what boot reads")
	}
	after := RunProbesWithOptions(context.Background(), cmd, opts)
	if len(after) != 1 || after[0].Output != "v2" {
		t.Fatalf("probe after force = %+v, want v2 written back under the same key", after)
	}
}
