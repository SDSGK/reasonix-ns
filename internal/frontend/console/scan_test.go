package console

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
)

func scanWriteTestFile(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestDetectProjectTypeMaven(t *testing.T) {
	root := testenv.TempDir(t)
	cases := []struct {
		name    string
		pom     string
		wantTyp ProjectType
		wantMod ProjectMode
	}{
		{
			name:    "boot jar",
			pom:     `<project><parent><version>3.2.0</version></parent><artifactId>demo</artifactId><dependencies><dependency>spring-boot-starter-web</dependency></dependencies><build><plugins><plugin>spring-boot-maven-plugin</plugin></plugins></build></project>`,
			wantTyp: TypeBoot,
			wantMod: ModeBoot,
		},
		{
			name:    "plain jar is lib",
			pom:     `<project><artifactId>demo</artifactId><packaging>jar</packaging></project>`,
			wantTyp: TypeLib,
			wantMod: "",
		},
		{
			name:    "war is tomcat",
			pom:     `<project><artifactId>demo</artifactId><packaging>war</packaging></project>`,
			wantTyp: TypeTomcat,
			wantMod: ModeTomcat,
		},
		{
			name:    "pom is aggregate",
			pom:     `<project><artifactId>parent</artifactId><packaging>pom</packaging><modules><module>a</module></modules></project>`,
			wantTyp: TypeAggregate,
			wantMod: "",
		},
		{
			name:    "boot parent counts as boot",
			pom:     `<project><parent><artifactId>spring-boot-starter-parent</artifactId></parent><artifactId>demo</artifactId></project>`,
			wantTyp: TypeBoot,
			wantMod: ModeBoot,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := filepath.Join(root, strings.ReplaceAll(tc.name, " ", "-"))
			scanWriteTestFile(t, filepath.Join(dir, "pom.xml"), tc.pom)
			gotTyp, gotMode := DetectProjectType(dir)
			if gotTyp != tc.wantTyp || gotMode != tc.wantMod {
				t.Fatalf("DetectProjectType = (%q, %q), want (%q, %q)", gotTyp, gotMode, tc.wantTyp, tc.wantMod)
			}
		})
	}
}

func TestDetectProjectTypeWebAndLegacy(t *testing.T) {
	root := testenv.TempDir(t)
	webDir := filepath.Join(root, "web")
	scanWriteTestFile(t, filepath.Join(webDir, "package.json"), `{"name":"demo-ui","scripts":{"dev":"vite","build":"vite build"}}`)
	scanWriteTestFile(t, filepath.Join(webDir, "vite.config.ts"), "export default { server: { port: 5173 } }")
	if typ, mode := DetectProjectType(webDir); typ != TypeWeb || mode != ModeWeb {
		t.Fatalf("vite project = (%q, %q)", typ, mode)
	}

	legacyDir := filepath.Join(root, "legacy")
	scanWriteTestFile(t, filepath.Join(legacyDir, "WebRoot", "WEB-INF", "web.xml"), "<web-app/>")
	scanWriteTestFile(t, filepath.Join(legacyDir, "WebRoot", "WEB-INF", "lib", "a.jar"), "jar")
	if typ, mode := DetectProjectType(legacyDir); typ != TypeWebRoot || mode != ModeWebRoot {
		t.Fatalf("legacy project = (%q, %q)", typ, mode)
	}

	emptyDir := filepath.Join(root, "empty")
	if err := os.MkdirAll(emptyDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if typ, mode := DetectProjectType(emptyDir); typ != TypeUnknown || mode != "" {
		t.Fatalf("empty dir = (%q, %q)", typ, mode)
	}
}

func TestScanProjectsIDsTypesAndSkips(t *testing.T) {
	root := testenv.TempDir(t)
	scanWriteTestFile(t, filepath.Join(root, "boot-app", "pom.xml"), `<project><artifactId>boot-app</artifactId><build><plugins><plugin>spring-boot-maven-plugin</plugin></plugins></build></project>`)
	scanWriteTestFile(t, filepath.Join(root, "boot-app", "src", "main", "resources", "application.properties"), "server.port=18080\nserver.servlet.context-path=/api\n")
	scanWriteTestFile(t, filepath.Join(root, "nested", "java-app", "pom.xml"), `<project><artifactId>java-app</artifactId><packaging>war</packaging></project>`)
	scanWriteTestFile(t, filepath.Join(root, "node_modules", "hidden-app", "package.json"), `{"name":"hidden"}`)
	scanWriteTestFile(t, filepath.Join(root, "node_modules", "hidden-app", "vite.config.ts"), `export default {}`)

	settings := DefaultSettings()
	settings.Folders = []Folder{{ID: "root", Name: "Root", Path: root, Enabled: true}}
	projects, warnings := ScanProjects(settings, ProjectConfigs{}, map[string]Usage{}, nil)
	if len(warnings) != 0 {
		t.Fatalf("unexpected warnings: %v", warnings)
	}
	if len(projects) != 2 {
		t.Fatalf("project count = %d, want 2: %+v", len(projects), projects)
	}
	byID := map[string]Project{}
	for _, p := range projects {
		if err := ValidateProjectID(p.ID); err != nil {
			t.Fatal(err)
		}
		if p.Source != SourceConsole || p.Status.State != StateStopped {
			t.Fatalf("project %s has source=%q state=%q", p.ID, p.Source, p.Status.State)
		}
		byID[p.ID] = p
	}
	boot, ok := byID["root/boot-app"]
	if !ok {
		t.Fatalf("boot project missing: %+v", byID)
	}
	if boot.Type != TypeBoot || !boot.Runnable || boot.Mode != ModeBoot {
		t.Fatalf("boot project wrong: %+v", boot)
	}
	if boot.Port == nil || *boot.Port != 18080 || boot.ContextPath != "/api" {
		t.Fatalf("boot declared port/context missing: %+v", boot)
	}
	if boot.URL != "http://127.0.0.1:18080/api" {
		t.Fatalf("boot url = %q", boot.URL)
	}
	tomcat, ok := byID["root/nested/java-app"]
	if !ok {
		t.Fatalf("nested project missing: %+v", byID)
	}
	if tomcat.Type != TypeTomcat || tomcat.Mode != ModeTomcat {
		t.Fatalf("tomcat project wrong: %+v", tomcat)
	}
}

func TestScanProjectsOverridesHiddenAndUsage(t *testing.T) {
	root := testenv.TempDir(t)
	appDir := filepath.Join(root, "app")
	hiddenDir := filepath.Join(root, "secret")
	scanWriteTestFile(t, filepath.Join(appDir, "package.json"), `{"name":"ui","scripts":{"dev":"vite","build":"vite build"}}`)
	scanWriteTestFile(t, filepath.Join(appDir, "vite.config.ts"), `export default { server: { port: 3000 } }`)
	scanWriteTestFile(t, filepath.Join(hiddenDir, "package.json"), `{"name":"secret","scripts":{"dev":"vite"}}`)
	scanWriteTestFile(t, filepath.Join(hiddenDir, "vite.config.js"), `export default {}`)

	port := 4321
	lastAt := "2026-01-02T03:04:05Z"
	settings := DefaultSettings()
	settings.Folders = []Folder{{ID: "f", Path: root, Enabled: true}}
	settings.JDKs["jdk17"] = "/opt/jdk17"
	cfgs := ProjectConfigs{
		"f/app": {
			Enabled: true, Port: &port, Mode: "web", Xmx: "1g", Xms: "256m",
			VMArgs: "-Dtest=1", ProgramArgs: "--mode=dev", BuildArgs: "ci",
			BuildScript: "build:prod", Notes: "note", WorkspaceRoot: "/tmp/workspace",
		},
		"f/secret": {Hidden: true},
	}
	usage := map[string]Usage{"f/app": {Count: 7, Score: 2.5, LastAt: &lastAt}}

	projects, _ := ScanProjects(settings, cfgs, usage, nil)
	if len(projects) != 1 {
		t.Fatalf("project count = %d, want 1 (hidden filtered): %+v", len(projects), projects)
	}
	p := projects[0]
	if p.ID != "f/app" || !p.Enabled {
		t.Fatalf("wrong project returned: %+v", p)
	}
	if p.Port == nil || *p.Port != port || p.URL != "http://127.0.0.1:4321" {
		t.Fatalf("port override missing: %+v", p)
	}
	if p.Mode != ModeWeb || p.Xmx != "1g" || p.Xms != "256m" || p.VMArgs != "-Dtest=1" ||
		p.ProgramArgs != "--mode=dev" || p.BuildArgs != "ci" || p.BuildScript != "build:prod" ||
		p.Notes != "note" || p.WorkspaceRoot != "/tmp/workspace" {
		t.Fatalf("overrides not applied: %+v", p)
	}
	if p.JDK != defaultJdk || p.JDKHome != "" {
		t.Fatalf("default jdk expected: %+v", p)
	}
	if p.Usage.Count != 7 || p.Usage.Score != 2.5 || p.Usage.LastAt != lastAt {
		t.Fatalf("usage not applied: %+v", p.Usage)
	}
}

func TestScanProjectsWorkspaceRootAndWarnings(t *testing.T) {
	root := testenv.TempDir(t)
	workspace := filepath.Join(root, "workspace")
	disabled := filepath.Join(root, "disabled-tree")
	scanWriteTestFile(t, filepath.Join(disabled, "app", "pom.xml"), `<project><artifactId>app</artifactId><build><plugins><plugin>spring-boot-maven-plugin</plugin></plugins></build></project>`)
	nested := filepath.Join(workspace, "sub", "app")
	scanWriteTestFile(t, filepath.Join(nested, "pom.xml"), `<project><artifactId>app</artifactId><build><plugins><plugin>spring-boot-maven-plugin</plugin></plugins></build></project>`)

	settings := DefaultSettings()
	settings.Folders = []Folder{
		{ID: "ok", Path: workspace, Enabled: true},
		{ID: "off", Path: disabled, Enabled: false},
		{ID: "missing", Path: filepath.Join(root, "does-not-exist"), Enabled: true},
	}
	projects, warnings := ScanProjects(settings, ProjectConfigs{}, map[string]Usage{}, []string{workspace, filepath.Join(workspace, "sub")})
	if len(warnings) != 1 || !strings.Contains(warnings[0], "does-not-exist") {
		t.Fatalf("warnings = %v", warnings)
	}
	if len(projects) != 1 {
		t.Fatalf("project count = %d, want 1: %+v", len(projects), projects)
	}
	p := projects[0]
	if p.FolderID != "ok" {
		t.Fatalf("disabled folder was scanned: %+v", p)
	}
	if p.WorkspaceRoot != filepath.Join(workspace, "sub") {
		t.Fatalf("closest workspace root = %q", p.WorkspaceRoot)
	}
}

func TestScanProjectsAggregateIncludesModules(t *testing.T) {
	root := testenv.TempDir(t)
	scanWriteTestFile(t, filepath.Join(root, "pom.xml"), `<project><artifactId>parent</artifactId><packaging>pom</packaging><modules><module>child</module></modules></project>`)
	scanWriteTestFile(t, filepath.Join(root, "child", "pom.xml"), `<project><artifactId>child</artifactId><build><plugins><plugin>spring-boot-maven-plugin</plugin></plugins></build></project>`)

	settings := DefaultSettings()
	settings.Folders = []Folder{{ID: "m", Path: root, Enabled: true}}
	projects, _ := ScanProjects(settings, ProjectConfigs{}, map[string]Usage{}, nil)
	if len(projects) != 2 {
		t.Fatalf("project count = %d, want 2: %+v", len(projects), projects)
	}
	types := map[string]ProjectType{}
	for _, p := range projects {
		types[p.ID] = p.Type
	}
	if types["m"] != TypeAggregate || types["m/child"] != TypeBoot {
		t.Fatalf("aggregate/module types = %+v", types)
	}
}

func TestScanProjectsExtraProjectAndSlug(t *testing.T) {
	root := testenv.TempDir(t)
	extra := filepath.Join(root, "项目 A")
	scanWriteTestFile(t, filepath.Join(extra, "WebRoot", "WEB-INF", "web.xml"), "<web-app/>")

	settings := DefaultSettings()
	settings.ExtraProjects = []string{extra}
	projects, _ := ScanProjects(settings, ProjectConfigs{}, map[string]Usage{}, nil)
	if len(projects) != 1 {
		t.Fatalf("project count = %d, want 1: %+v", len(projects), projects)
	}
	p := projects[0]
	if !strings.HasPrefix(p.ID, "custom/") || strings.Contains(p.ID, "项目") {
		t.Fatalf("slug id = %q", p.ID)
	}
	if err := ValidateProjectID(p.ID); err != nil {
		t.Fatal(err)
	}
	if p.Type != TypeWebRoot || !p.Runnable {
		t.Fatalf("extra project type = %q runnable=%v", p.Type, p.Runnable)
	}
}

func TestScanWebRunScripts(t *testing.T) {
	dir := testenv.TempDir(t)
	pkg := `{"name":"app","scripts":{"dev":"vite","dev:test":"vite --mode test","dev:prod":"vite --mode production","build":"vite build","test":"vitest","preview":"vite preview"}}`
	if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(pkg), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "vite.config.ts"), []byte("export default {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	web := scanParseWebConfig(dir)
	if web == nil {
		t.Fatal("scanParseWebConfig returned nil")
	}
	want := []string{"dev", "dev:prod", "dev:test"}
	if !reflect.DeepEqual(web.RunScripts, want) {
		t.Fatalf("RunScripts = %v, want %v", web.RunScripts, want)
	}
	if web.DevScript != "dev" {
		t.Fatalf("DevScript = %q, want dev", web.DevScript)
	}
	if web.PackageManager != "npm" {
		t.Fatalf("PackageManager = %q, want npm", web.PackageManager)
	}
}

func TestScanDetectPackageManager(t *testing.T) {
	cases := []struct {
		name string
		pkg  string
		lock string
		want string
	}{
		{"pnpm lock", `{"name":"app"}`, "pnpm-lock.yaml", "pnpm"},
		{"bun lock", `{"name":"app"}`, "bun.lockb", "bun"},
		{"yarn lock", `{"name":"app"}`, "yarn.lock", "yarn"},
		{"npm lock", `{"name":"app"}`, "package-lock.json", "npm"},
		{"packageManager field", `{"name":"app","packageManager":"pnpm@8.0.0"}`, "package-lock.json", "pnpm"},
		{"no hint defaults npm", `{"name":"app"}`, "", "npm"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := testenv.TempDir(t)
			if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(tc.pkg), 0o644); err != nil {
				t.Fatal(err)
			}
			if tc.lock != "" {
				if err := os.WriteFile(filepath.Join(dir, tc.lock), []byte(""), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			if got := scanDetectPackageManager(dir); got != tc.want {
				t.Fatalf("detect = %q, want %q", got, tc.want)
			}
		})
	}
}
