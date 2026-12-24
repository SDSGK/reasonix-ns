package console

import (
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

// A GUI-launched host has no CATALINA_HOME and no brew on PATH. Tomcat must be
// discovered from the per-user Library or a work directory, otherwise the
// launch falls back to a bare catalina.sh that is not on PATH.
func TestFindPlatformTomcatHomeFromUserLibrary(t *testing.T) {
	home := testenv.TempDir(t)
	t.Setenv("HOME", home)
	t.Setenv("CATALINA_HOME", "")
	t.Setenv("TOMCAT_HOME", "")
	tomcat := filepath.Join(home, "Library", "Tomcat")
	if err := os.MkdirAll(filepath.Join(tomcat, "bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(tomcat, "bin", "catalina.sh"), []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got := findPlatformTomcatHome(); got != tomcat {
		t.Fatalf("tomcat home = %q, want %q", got, tomcat)
	}
}
