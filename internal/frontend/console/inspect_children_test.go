package console

import (
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

// A workspace can be a small monorepo: a Vite front end, a Spring Boot back
// end and an Electron client. Each runnable child must become its own star
// with a flavour the galaxy can tell apart.
func TestInspectWorkspaceChildren(t *testing.T) {
	root := testenv.TempDir(t)

	// Front end (Vite + Vue).
	scanWriteTestFile(t, filepath.Join(root, "web", "package.json"), `{"name":"web","scripts":{"dev":"vite"}}`)
	scanWriteTestFile(t, filepath.Join(root, "web", "vite.config.ts"), "export default { server: { port: 5173 } }")
	// Back end (Maven/Spring Boot).
	scanWriteTestFile(t, filepath.Join(root, "api", "pom.xml"), `<project><parent><artifactId>spring-boot-starter-parent</artifactId></parent></project>`)
	// Electron client — runnable via its dev script, no vite.config.
	scanWriteTestFile(t, filepath.Join(root, "desktop", "package.json"), `{"name":"desktop","scripts":{"dev":"electron ."},"devDependencies":{"electron":"^30.0.0"}}`)
	// uni-app client.
	scanWriteTestFile(t, filepath.Join(root, "mobile", "package.json"), `{"name":"mobile","scripts":{"dev":"uni"},"dependencies":{"@dcloudio/uni-app":"^3.0.0"}}`)
	scanWriteTestFile(t, filepath.Join(root, "mobile", "vite.config.ts"), "export default {}")
	// A non-project folder must be ignored.
	_ = filepath.Join(root, "docs")

	children := InspectWorkspaceChildren(root, filepath.Join(root, "runtime"))
	byName := map[string]Project{}
	for _, p := range children {
		byName[filepath.Base(p.Dir)] = p
	}
	if len(children) != 4 {
		t.Fatalf("children = %d, want 4 (%+v)", len(children), children)
	}
	want := map[string]ProjectType{
		"web":     TypeFrontend,
		"api":     TypeBackend,
		"desktop": TypeElectron,
		"mobile":  TypeUniApp,
	}
	for name, flavor := range want {
		p, ok := byName[name]
		if !ok {
			t.Fatalf("missing child %q", name)
		}
		if p.Flavor != flavor {
			t.Fatalf("%s flavor = %q, want %q", name, p.Flavor, flavor)
		}
		if !p.Runnable {
			t.Fatalf("%s is not runnable", name)
		}
		if p.Source != SourceWorkspace || p.WorkspaceRoot != root {
			t.Fatalf("%s source/root = %q/%q, want workspace/%q", name, p.Source, p.WorkspaceRoot, root)
		}
	}
}

func TestScanPackageFlavor(t *testing.T) {
	root := testenv.TempDir(t)
	cases := []struct {
		name string
		pkg  string
		want ProjectType
	}{
		{"express backend", `{"dependencies":{"express":"^4"}}`, TypeBackend},
		{"nest backend", `{"dependencies":{"@nestjs/core":"^10"}}`, TypeBackend},
		{"electron client", `{"devDependencies":{"electron":"^30"}}`, TypeElectron},
		{"uniapp", `{"dependencies":{"@dcloudio/uni-app":"^3"}}`, TypeUniApp},
		{"plain frontend", `{"dependencies":{"react":"^18"}}`, TypeFrontend},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := filepath.Join(root, tc.name)
			scanWriteTestFile(t, filepath.Join(dir, "package.json"), tc.pkg)
			if got := scanPackageFlavor(dir); got != tc.want {
				t.Fatalf("flavor = %q, want %q", got, tc.want)
			}
		})
	}
}
