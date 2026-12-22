package console

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
)

func TestSetDeclaredPortVite(t *testing.T) {
	dir := filepath.Join(testenv.TempDir(t), "web")
	cfg := filepath.Join(dir, "vite.config.ts")
	scanWriteTestFile(t, cfg, "export default defineConfig({ plugins: [vue()], server: { host: '0.0.0.0', port: 5173 } })")
	p := Project{Dir: dir, Type: TypeWeb}
	if err := SetDeclaredPort(p, 3810); err != nil {
		t.Fatal(err)
	}
	body, _ := os.ReadFile(cfg)
	if !strings.Contains(string(body), "port: 3810") || strings.Contains(string(body), "port: 5173") {
		t.Fatalf("vite config not updated: %s", body)
	}
	if !strings.Contains(string(body), "plugins: [vue()]") {
		t.Fatalf("unrelated config content was lost: %s", body)
	}
}

func TestSetDeclaredPortProperties(t *testing.T) {
	dir := filepath.Join(testenv.TempDir(t), "api")
	props := filepath.Join(dir, "src", "main", "resources", "application.properties")
	scanWriteTestFile(t, props, "spring.application.name=demo\nserver.port=18080\nserver.servlet.context-path=/api\n")
	p := Project{Dir: dir, Type: TypeBoot}
	if err := SetDeclaredPort(p, 19090); err != nil {
		t.Fatal(err)
	}
	body, _ := os.ReadFile(props)
	if !strings.Contains(string(body), "server.port=19090") || !strings.Contains(string(body), "context-path=/api") {
		t.Fatalf("properties not updated: %s", body)
	}
}

func TestSetDeclaredPortNoDeclaredFile(t *testing.T) {
	dir := filepath.Join(testenv.TempDir(t), "bare")
	scanWriteTestFile(t, filepath.Join(dir, "package.json"), `{"scripts":{"dev":"vite"}}`)
	scanWriteTestFile(t, filepath.Join(dir, "vite.config.ts"), "export default {}")
	p := Project{Dir: dir, Type: TypeWeb}
	if err := SetDeclaredPort(p, 3810); err == nil {
		t.Fatal("expected refusal when no port was declared in config")
	}
}
