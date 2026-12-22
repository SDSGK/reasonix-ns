package serve

import (
	"sync"
	"testing"
)

// The window polls /console/inspect every couple of seconds, so InspectDirs
// rewrites workspaceDirs concurrently. Before the map was guarded, two
// overlapping inspects crashed the host with a concurrent map write fatal.
// Run with -race to catch a regression.
func TestInspectDirsConcurrentPollsAreRaceFree(t *testing.T) {
	k, dir := galaxyTestRuntime(t)
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			projects := k.InspectDirs([]string{dir})
			if len(projects) == 0 {
				t.Errorf("InspectDirs returned no projects for %s", dir)
			}
			// A read on the same map from another route must not race with
			// the writes above.
			_, _ = k.Logs("missing-id")
		}()
	}
	wg.Wait()
}
