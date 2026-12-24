package console

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
)

// Toolchain installations are often kept under a work directory rather than a
// system prefix. A directory that contains bin/mvn must be discovered by name,
// including paths nested below Desktop (e.g. Desktop/work.nosync/maven).
func TestScanToolchainInstallationsFromUserWorkDirs(t *testing.T) {
	home := testenv.TempDir(t)
	t.Setenv("HOME", home)
	// os.UserHomeDir on darwin reads HOME when set; build a Desktop work tree.
	root := filepath.Join(home, "Desktop", "work.nosync", "maven")
	maven := filepath.Join(root, "apache-maven-9.9.9")
	node := filepath.Join(filepath.Join(home, "Desktop", "work.nosync", "node"), "node-v22.0.0")
	for _, base := range []string{maven, node} {
		if err := os.MkdirAll(filepath.Join(base, "bin"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	binName, nodeName := "mvn", "node"
	if got := platformCmdName("mvn"); got != binName {
		t.Skipf("platform executable name is %q, test assumes %q", got, binName)
	}
	for _, p := range []string{filepath.Join(maven, "bin", binName), filepath.Join(node, "bin", nodeName)} {
		if err := os.WriteFile(p, []byte("#!/bin/sh\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	mavens, nodes := scanToolchainInstallations()
	foundMaven := false
	for _, p := range mavens {
		if strings.HasSuffix(p, "apache-maven-9.9.9") {
			foundMaven = true
		}
	}
	if !foundMaven {
		t.Fatalf("maven install not scanned: %v", mavens)
	}
	foundNode := false
	for _, p := range nodes {
		if strings.HasSuffix(p, "node-v22.0.0") {
			foundNode = true
		}
	}
	if !foundNode {
		t.Fatalf("node install not scanned: %v", nodes)
	}
}
