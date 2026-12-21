package console

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
)

func TestBuildMavenArgsQuickDropsClean(t *testing.T) {
	got := buildMavenArgs("clean package -DskipTests", false, true, "")
	want := []string{"-B", "package", "-DskipTests"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("quick Maven args = %v, want %v", got, want)
	}
}

func TestBuildMavenArgsCleanKeepsClean(t *testing.T) {
	got := buildMavenArgs("clean package -DskipTests", true, false, "")
	want := []string{"-B", "clean", "package", "-DskipTests"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("full Maven args = %v, want %v", got, want)
	}
}

func TestBuildMavenArgsCleanOnlyFallsBackToPackage(t *testing.T) {
	got := buildMavenArgs("clean", false, true, "")
	want := []string{"-B", "package"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("clean-only quick args = %v, want %v", got, want)
	}
}

func TestBuildMavenArgsAggregateModule(t *testing.T) {
	got := buildMavenArgs("clean package", false, true, "modules/foo")
	want := []string{"-B", "-pl", "modules/foo", "-am", "package"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("aggregate Maven args = %v, want %v", got, want)
	}
}

func TestBuildMavenArgsQuotedTokens(t *testing.T) {
	got := buildMavenArgs(`clean package "-Darg=hello world"`, false, true, "")
	want := []string{"-B", "package", "-Darg=hello world"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("quoted goals = %v, want %v", got, want)
	}
}

func TestBuildScriptNamePrecedence(t *testing.T) {
	p := Project{Web: &WebInfo{BuildScript: "web-script"}}
	if got := buildScriptName(p); got != "web-script" {
		t.Fatalf("scanned web script = %q, want web-script", got)
	}
	p.BuildScript = "override"
	if got := buildScriptName(p); got != "override" {
		t.Fatalf("override script = %q, want override", got)
	}
	if got := buildScriptName(Project{}); got != "build" {
		t.Fatalf("default script = %q, want build (manager.js:293)", got)
	}
}

func TestBuildLegacyPlanJavacArgs(t *testing.T) {
	root := testenv.TempDir(t)
	srcDir := filepath.Join(root, "src", "java")
	if err := os.MkdirAll(filepath.Join(srcDir, "pkg"), 0o755); err != nil {
		t.Fatal(err)
	}
	javaFile := filepath.Join(srcDir, "pkg", "Demo.java")
	if err := os.WriteFile(javaFile, []byte("package pkg; class Demo {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	webRoot := filepath.Join(root, "WebRoot")
	jdkHome := filepath.Join(root, "jdk")
	if err := os.MkdirAll(filepath.Join(jdkHome, "bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	javacStub := filepath.Join(jdkHome, "bin", buildExeName("javac"))
	if err := os.WriteFile(javacStub, []byte("stub"), 0o755); err != nil {
		t.Fatal(err)
	}
	tomcatHome := filepath.Join(root, "tomcat")
	p := Project{
		Dir:     root,
		Type:    TypeWebRoot,
		JDKHome: jdkHome,
		Legacy: &LegacyInfo{
			WebRoot:   webRoot,
			SourceDir: srcDir,
		},
	}
	settings := Settings{TomcatHome: tomcatHome}
	runtimeDir := filepath.Join(root, "runtime")
	plan, err := buildLegacyPlan(p, settings, runtimeDir)
	if err != nil {
		t.Fatalf("buildLegacyPlan: %v", err)
	}
	if plan.Cmd != javacStub {
		t.Fatalf("javac path = %q, want %q", plan.Cmd, javacStub)
	}
	wantPrefix := []string{"-encoding", "UTF-8", "-nowarn", "-d", filepath.Join(webRoot, "WEB-INF", "classes"), "-cp"}
	if len(plan.Args) < len(wantPrefix)+2 {
		t.Fatalf("javac args too short: %v", plan.Args)
	}
	for i, want := range wantPrefix {
		if plan.Args[i] != want {
			t.Fatalf("javac args[%d] = %q, want %q (all: %v)", i, plan.Args[i], want, plan.Args)
		}
	}
	classpath := plan.Args[6]
	wantParts := []string{
		filepath.Join(webRoot, "WEB-INF", "lib", "*"),
		filepath.Join(webRoot, "WEB-INF", "classes"),
		filepath.Join(tomcatHome, "lib", "servlet-api.jar"),
		filepath.Join(tomcatHome, "lib", "jsp-api.jar"),
	}
	if got := strings.Split(classpath, string(os.PathListSeparator)); !reflect.DeepEqual(got, wantParts) {
		t.Fatalf("classpath = %v, want %v", got, wantParts)
	}
	last := plan.Args[len(plan.Args)-1]
	if !strings.HasPrefix(last, "@") || !strings.HasSuffix(last, "legacy-sources.txt") {
		t.Fatalf("argfile flag = %q", last)
	}
	body, err := os.ReadFile(strings.TrimPrefix(last, "@"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(body)) != javaFile {
		t.Fatalf("argfile = %q, want %q", body, javaFile)
	}
}

func TestBuildNpmBinPrefersNodeHome(t *testing.T) {
	home := testenv.TempDir(t)
	name := buildCmdName("npm")
	path := filepath.Join(home, name)
	if err := os.WriteFile(path, []byte("stub"), 0o755); err != nil {
		t.Fatal(err)
	}
	got, err := buildNpmBin(Settings{NodeHome: home})
	if err != nil {
		t.Fatalf("buildNpmBin: %v", err)
	}
	if got != path {
		t.Fatalf("npm path = %q, want %q", got, path)
	}
}

func TestBuildDepsNeeded(t *testing.T) {
	root := testenv.TempDir(t)
	p := Project{Dir: root}
	if !buildDepsNeeded(p) {
		t.Fatal("missing node_modules must require install")
	}
	modDir := filepath.Join(root, "node_modules")
	if err := os.MkdirAll(modDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(modDir, "dep"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if buildDepsNeeded(p) {
		t.Fatal("installed deps without newer lock must not require install")
	}
	lock := filepath.Join(root, "package-lock.json")
	if err := os.WriteFile(lock, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	future := time.Now().Add(2 * time.Minute)
	if err := os.Chtimes(lock, future, future); err != nil {
		t.Fatal(err)
	}
	if !buildDepsNeeded(p) {
		t.Fatal("lock file newer than node_modules must require install")
	}
}

func writeBuildStatus(t *testing.T, dir, stamp string) {
	t.Helper()
	record := buildStateRecord{StartedAt: stamp, FinishedAt: stamp, Success: true, LastSuccessAt: stamp}
	body, err := marshalIndent(record)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, buildStatusFile), body, 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestSourcesStale(t *testing.T) {
	root := testenv.TempDir(t)
	srcDir := filepath.Join(root, "src")
	if err := os.MkdirAll(srcDir, 0o755); err != nil {
		t.Fatal(err)
	}
	srcFile := filepath.Join(srcDir, "Main.java")
	if err := os.WriteFile(srcFile, []byte("class Main {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	p := Project{Dir: root, Type: TypeBoot, Runnable: true}
	runtimeDir := testenv.TempDir(t)

	// No status record: stale.
	if !SourcesStale(p, runtimeDir) {
		t.Fatal("missing build-status.json must be stale")
	}

	// Source newer than last success: stale.
	writeBuildStatus(t, runtimeDir, "2020-01-01T00:00:00Z")
	if !SourcesStale(p, runtimeDir) {
		t.Fatal("source newer than last success must be stale")
	}

	// Source older than last success: fresh.
	future := time.Now().Add(2 * time.Minute).UTC().Truncate(time.Second)
	if err := os.Chtimes(srcFile, future, future); err != nil {
		t.Fatal(err)
	}
	writeBuildStatus(t, runtimeDir, future.Format(time.RFC3339))
	if SourcesStale(p, runtimeDir) {
		t.Fatal("source older than last success must not be stale")
	}
}

func TestSourcesStaleFailures(t *testing.T) {
	root := testenv.TempDir(t)
	srcDir := filepath.Join(root, "src")
	if err := os.MkdirAll(srcDir, 0o755); err != nil {
		t.Fatal(err)
	}
	srcFile := filepath.Join(srcDir, "Main.java")
	if err := os.WriteFile(srcFile, []byte("class Main {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	p := Project{Dir: root, Type: TypeBoot}
	if err := os.WriteFile(filepath.Join(root, buildStatusFile), []byte("not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if !SourcesStale(p, root) {
		t.Fatal("corrupt status must be stale")
	}
	if !SourcesStale(p, "") {
		t.Fatal("empty runtime dir must be stale")
	}
}

func TestBuildResultJSONTags(t *testing.T) {
	got := BuildResult{OK: true, Cmd: "mvn", Args: []string{"-B"}, StartedAt: "now"}
	body, err := marshalIndent(got)
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{`"ok"`, `"cmd"`, `"args"`, `"startedAt"`} {
		if !strings.Contains(string(body), key) {
			t.Fatalf("BuildResult JSON missing %s: %s", key, body)
		}
	}
}
