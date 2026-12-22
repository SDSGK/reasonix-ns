package console

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
)

func TestTeleClock(t *testing.T) {
	cases := []struct {
		in   string
		want int64
		ok   bool
	}{
		{"00:05.31", 5, true},
		{"01:02:03", 3723, true},
		{"2-03:04:05", 2*86400 + 3*3600 + 4*60 + 5, true},
		{"", 0, false},
		{"bogus", 0, false},
	}
	for _, c := range cases {
		got, ok := teleClock(c.in)
		if got != c.want || ok != c.ok {
			t.Errorf("teleClock(%q) = (%d,%v), want (%d,%v)", c.in, got, ok, c.want, c.ok)
		}
	}
}

func TestTeleParsePS(t *testing.T) {
	// ps -p <pid> -o %cpu,rss,nlwp,etime 不输出 pid 列；pid 由调用方传入。
	out := "  %CPU    RSS  NLWP   ELAPSED\n" +
		"  12.3  524288   37   01:02:03\n"
	got, err := teleParsePS(out)
	if err != nil {
		t.Fatalf("teleParsePS: %v", err)
	}
	if got.CPUPercent != 12.3 || got.RSSMb != 512 || got.Threads != 37 || got.UptimeSec != 3723 {
		t.Fatalf("unexpected parse result: %+v", got)
	}

	got2, err := teleParsePS(" 99.9  1024  11   1-00:00:01\n")
	if err != nil {
		t.Fatalf("teleParsePS single line: %v", err)
	}
	if got2.CPUPercent != 99.9 || got2.RSSMb != 1 || got2.UptimeSec != 86401 {
		t.Fatalf("unexpected single-line result: %+v", got2)
	}

	if _, err := teleParsePS("%CPU RSS NLWP ELAPSED\n"); err == nil {
		t.Fatal("expected error for ps output without process row")
	}
}

func TestTeleParseJstat(t *testing.T) {
	sample := `S0C    S1C    S0U    S1U      EC       EU        OC         OU       MC     MU    YGC    FGC
512.0  512.0  100.0    0.0   4096.0   2048.0   8192.0    4096.0   2048.0 1024.0  12      2
`
	heap := teleParseJstat(sample)
	if heap == nil {
		t.Fatal("teleParseJstat returned nil")
	}
	// used=(EU+OU+S0U+S1U)=6244KB->6.1MB; committed=(EC+OC+S0C+S1C)=13312KB->13MB
	if heap.UsedMb != 6.1 || heap.Committed != 13 || heap.MetaUsed != 1 || heap.MetaMax != 2 || heap.GCCount != 14 {
		t.Fatalf("unexpected heap: %+v", heap)
	}

	shuffled := `OC      EC     OU     EU    FGC    YGC    MU     MC
8192.0  4096.0  4096.0 2048.0  2     12   1024.0 2048.0
`
	heap2 := teleParseJstat(shuffled)
	if heap2 == nil || heap2.UsedMb != 6 || heap2.Committed != 12 || heap2.GCCount != 14 {
		t.Fatalf("shuffled columns: %+v", heap2)
	}
	if teleParseJstat("S0C S1C\n1 2\n") != nil {
		t.Fatal("expected nil when EC/OC columns are missing")
	}
}

func TestTeleParseCIM(t *testing.T) {
	one := `{"pid":123,"rss":268435456,"cpuSec":12.34,"uptimeSec":3600,"threads":42}`
	samples, err := teleParseCIM(one)
	if err != nil || len(samples) != 1 || samples[0].PID != 123 || samples[0].Threads != 42 {
		t.Fatalf("single CIM object: %+v, err=%v", samples, err)
	}
	many := `[{"pid":1,"rss":1048576,"cpuSec":1.5,"uptimeSec":10,"threads":2},{"pid":0,"rss":1}]`
	samples, err = teleParseCIM(many)
	if err != nil || len(samples) != 1 || samples[0].PID != 1 {
		t.Fatalf("CIM array: %+v, err=%v", samples, err)
	}
}

func TestTeleShouldSkipAndSafeTarget(t *testing.T) {
	if !teleShouldSkip(".hidden/file", nil) || !teleShouldSkip("a/../b", nil) || !teleShouldSkip("node_modules/x", nil) {
		t.Fatal("expected unsafe or hidden paths to be skipped")
	}
	if teleShouldSkip("static/app.css", []string{"WEB-INF"}) {
		t.Fatal("normal path should not be skipped")
	}
	if !teleShouldSkip("WEB-INF/web.xml", []string{"WEB-INF"}) {
		t.Fatal("excluded prefix should be skipped")
	}
	base := testenv.TempDir(t)
	path, err := teleSafeTarget(base, "static/app.css")
	if err != nil || path != filepath.Join(base, "static", "app.css") {
		t.Fatalf("safe target: %q, err=%v", path, err)
	}
	if _, err := teleSafeTarget(base, "../outside"); err == nil {
		t.Fatal("expected traversal to be rejected")
	}
}

func TestDiscoverLogSourcesClassification(t *testing.T) {
	root := testenv.TempDir(t)
	t.Setenv("REASONIX_CONSOLE_HOME", root)
	logDir := filepath.Join(root, "runtime", filepath.FromSlash("folder/proj"), "logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(logDir, "console.log"), []byte("boot"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(logDir, "build.log"), []byte("build"), 0o644); err != nil {
		t.Fatal(err)
	}

	appLogDir := filepath.Join(root, "applogs")
	if err := os.MkdirAll(appLogDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(appLogDir, "app.log"), []byte("app"), 0o644); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-time.Hour)
	if err := os.Chtimes(filepath.Join(appLogDir, "app.log"), old, old); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(appLogDir, "newer.out"), []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(appLogDir, "ignore.txt"), []byte("no"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("REASONIX_CONSOLE_LOG_DIRS", appLogDir)

	p := Project{ID: "folder/proj", Name: "proj", Dir: root}
	sources := DiscoverLogSourcesIn(p, "")
	if len(sources) != 4 {
		t.Fatalf("expected 2 managed + 2 discovered sources, got %d: %+v", len(sources), sources)
	}
	if !sources[0].Managed || sources[0].ID != "console.log" || sources[1].ID != "build.log" || !sources[1].Managed {
		t.Fatalf("managed sources must come first: %+v", sources[:2])
	}
	if sources[0].Size != 4 || sources[0].Mtime == "" {
		t.Fatalf("managed source metadata missing: %+v", sources[0])
	}
	if sources[2].Managed || sources[2].Path != filepath.Join(appLogDir, "newer.out") {
		t.Fatalf("newest unmanaged source should be first in discovered group: %+v", sources[2])
	}
	if sources[3].Path != filepath.Join(appLogDir, "app.log") || sources[3].Dir != appLogDir {
		t.Fatalf("unmanaged source metadata: %+v", sources[3])
	}
}

func TestDiscoverLogSourcesInferredFromConfig(t *testing.T) {
	root := testenv.TempDir(t)
	t.Setenv("REASONIX_CONSOLE_HOME", root)
	t.Setenv("REASONIX_CONSOLE_LOG_DIRS", "")
	target := filepath.Join(root, "logs")
	if err := os.MkdirAll(target, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(target, "service.log"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	resources := filepath.Join(root, "src", "main", "resources")
	if err := os.MkdirAll(resources, 0o755); err != nil {
		t.Fatal(err)
	}
	config := `<configuration><property name="LOG_PATH" value="` + filepath.ToSlash(target) + `"/></configuration>` + "\n"
	if err := os.WriteFile(filepath.Join(resources, "logback.xml"), []byte(config), 0o644); err != nil {
		t.Fatal(err)
	}
	sources := DiscoverLogSourcesIn(Project{ID: "g/p", Dir: root}, "")
	found := false
	for _, src := range sources {
		if src.Path == filepath.Join(target, "service.log") && !src.Managed {
			found = true
		}
	}
	if !found {
		t.Fatalf("inferred log source not found: %+v", sources)
	}
}

func TestSyncStaticFilesFramework(t *testing.T) {
	root := testenv.TempDir(t)
	t.Setenv("REASONIX_CONSOLE_EXPLODED", "")

	if err := SyncStaticFiles(Project{Runnable: true, Mode: ModeBoot}); err != nil {
		t.Fatalf("boot project should no-op: %v", err)
	}

	source := filepath.Join(root, "src", "main", "resources", "static")
	if err := os.MkdirAll(source, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "app.css"), []byte("body{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, ".hidden"), []byte("skip"), 0o644); err != nil {
		t.Fatal(err)
	}
	exploded := filepath.Join(root, "target", "demo.war")
	if err := os.MkdirAll(filepath.Join(exploded, "WEB-INF", "classes"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("REASONIX_CONSOLE_EXPLODED", exploded)

	p := Project{ID: "g/p", Dir: root, Runnable: true, Mode: ModeTomcat, Type: TypeTomcat}
	if err := SyncStaticFiles(p); err != nil {
		t.Fatalf("SyncStaticFiles: %v", err)
	}
	target := filepath.Join(exploded, "WEB-INF", "classes", "app.css")
	body, err := os.ReadFile(target)
	if err != nil || string(body) != "body{}" {
		t.Fatalf("synced content: %q, err=%v", body, err)
	}
	if _, err := os.Stat(filepath.Join(exploded, "WEB-INF", "classes", ".hidden")); !os.IsNotExist(err) {
		t.Fatal("hidden file should be skipped")
	}

	if err := os.Remove(filepath.Join(source, "app.css")); err != nil {
		t.Fatal(err)
	}
	if err := SyncStaticFiles(p); err != nil {
		t.Fatalf("second SyncStaticFiles: %v", err)
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatalf("stale target file should be removed: %v", err)
	}
}

func TestTeleTail(t *testing.T) {
	path := filepath.Join(testenv.TempDir(t), "app.log")
	if err := os.WriteFile(path, []byte("l1\nl2\nl3\nl4\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := teleTail(path, 2); got != "l3\nl4" {
		t.Fatalf("teleTail: %q", got)
	}
	if got := teleTail(path+"-missing", 10); got != "" {
		t.Fatalf("missing file: %q", got)
	}
}

func TestSampleMetricsInvalidPID(t *testing.T) {
	if _, err := SampleMetrics(0, TypeBoot); err == nil {
		t.Fatal("expected error for invalid pid")
	}
}
