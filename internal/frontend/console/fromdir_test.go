package console

import (
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

// A workspace star is built from a directory, not from the scan pipeline, so
// it must read the declared port itself. Without this, a Vite project started
// from the terminal shows "port unassigned" in the galaxy even though the
// port is right there in vite.config.
func TestProjectFromDirReadsDeclaredPort(t *testing.T) {
	root := testenv.TempDir(t)

	web := filepath.Join(root, "web")
	scanWriteTestFile(t, filepath.Join(web, "package.json"), `{"name":"demo-ui","scripts":{"dev":"vite","build":"vite build"}}`)
	scanWriteTestFile(t, filepath.Join(web, "vite.config.ts"), "export default { server: { port: 3810 } }")
	p, err := ProjectFromDir(web)
	if err != nil {
		t.Fatal(err)
	}
	if p.Port == nil || *p.Port != 3810 {
		t.Fatalf("vite workspace port = %v, want 3810", p.Port)
	}

	boot := filepath.Join(root, "boot")
	scanWriteTestFile(t, filepath.Join(boot, "pom.xml"), `<project><parent><artifactId>spring-boot-starter-parent</artifactId></parent></project>`)
	scanWriteTestFile(t, filepath.Join(boot, "src", "main", "resources", "application.properties"), "server.port=18080\n")
	bp, err := ProjectFromDir(boot)
	if err != nil {
		t.Fatal(err)
	}
	if bp.Port == nil || *bp.Port != 18080 {
		t.Fatalf("boot workspace port = %v, want 18080", bp.Port)
	}

	// A config with no declared port must stay unassigned rather than inventing
	// a default — Vite picks its own port in that case and the galaxy reads the
	// real one from the runtime log after launch.
	bare := filepath.Join(root, "bare")
	scanWriteTestFile(t, filepath.Join(bare, "package.json"), `{"name":"bare","scripts":{"dev":"vite"}}`)
	scanWriteTestFile(t, filepath.Join(bare, "vite.config.ts"), "export default { }")
	pp, err := ProjectFromDir(bare)
	if err != nil {
		t.Fatal(err)
	}
	if pp.Port != nil {
		t.Fatalf("bare workspace port = %v, want nil", pp.Port)
	}
}

// Vite prints the real bound port in its startup log. With HTTPS enabled the
// URL is https://, which must still be recognised — otherwise a TLS project's
// actual port (which can drift from the configured one) is lost.
func TestParseRuntimePortHTTPS(t *testing.T) {
	root := testenv.TempDir(t)
	log := filepath.Join(root, "console.log")
	scanWriteTestFile(t, log, "  VITE v6.4.1 ready\n  ➜  Local:   https://localhost:3810/\n  ➜  Network: https://192.168.1.9:3810/\n")
	port, ok := parseRuntimePort(log)
	if !ok || port != 3810 {
		t.Fatalf("parseRuntimePort(https) = (%d, %v), want (3810, true)", port, ok)
	}
}
