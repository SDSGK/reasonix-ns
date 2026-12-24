package serve

import (
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/frontend/console"
)

func TestRuntimeSettingsFillsDetectedJDKsForDefaultJdk(t *testing.T) {
	t.Setenv("REASONIX_HOME", testenv.TempDir(t))
	home := testenv.TempDir(t)
	store, err := console.NewStore(home)
	if err != nil {
		t.Fatal(err)
	}
	set, err := store.LoadSettings()
	if err != nil {
		t.Fatal(err)
	}
	set.DefaultJDK = "jdk8"
	if err := store.SaveSettings(set); err != nil {
		t.Fatal(err)
	}
	rt := &kernelConsoleRuntime{store: store, root: store.Root()}
	effective, err := rt.settings()
	if err != nil {
		t.Fatal(err)
	}
	if detected := console.CachedPlatformJDKs()["jdk8"]; detected != "" && effective.JDKs["jdk8"] != detected {
		t.Fatalf("defaultJdk jdk8 resolved to %q, want detected %q", effective.JDKs["jdk8"], detected)
	}
}
