package console

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

func TestDefaultSettingsAreCrossPlatform(t *testing.T) {
	s := DefaultSettings()
	if s.Host != DefaultHost || s.Port != DefaultPort {
		t.Fatalf("unexpected defaults: host=%q port=%d", s.Host, s.Port)
	}
	if len(s.Folders) != 0 || len(s.JDKs) != 0 || len(s.ExtraProjects) != 0 {
		t.Fatal("defaults must not prefill machine-specific paths")
	}
	if s.DefaultXmx != "512m" || s.DefaultBuildArgs != defaultBuildArgs {
		t.Fatal("unexpected default toolchain params")
	}
}

func TestStoreRoundTrip(t *testing.T) {
	dir := testenv.TempDir(t)
	s, err := NewStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Ensure(); err != nil {
		t.Fatal(err)
	}

	// Absent files return clean defaults.
	got, err := s.LoadSettings()
	if err != nil {
		t.Fatal(err)
	}
	if got.DefaultJDK != defaultJdk {
		t.Fatalf("missing settings did not yield defaults: %+v", got)
	}
	cfgs, err := s.LoadProjects()
	if err != nil || len(cfgs) != 0 {
		t.Fatalf("missing projects: %v %+v", err, cfgs)
	}

	port := 9997
	// Absolute paths must be built for the host OS: a POSIX literal like
	// "/tmp/shyjj" is not absolute on Windows and the store rejects it.
	jdk8 := filepath.Join(os.TempDir(), "jdk8")
	set := DefaultSettings()
	set.Folders = []Folder{{ID: "shyjj", Name: "shyjj", Path: filepath.Join(os.TempDir(), "shyjj"), Enabled: true}}
	set.JDKs["jdk8"] = jdk8
	if err := s.SaveSettings(set); err != nil {
		t.Fatal(err)
	}
	cfgs["shyjj/qygl"] = ProjectConfig{Enabled: true, Port: &port, JDK: "jdk8"}
	if err := s.SaveProjects(cfgs); err != nil {
		t.Fatal(err)
	}

	got, err = s.LoadSettings()
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Folders) != 1 || got.Folders[0].ID != "shyjj" || got.JDKs["jdk8"] != jdk8 {
		t.Fatalf("settings round trip failed: %+v", got)
	}
	gotCfgs, err := s.LoadProjects()
	if err != nil {
		t.Fatal(err)
	}
	if gotCfgs["shyjj/qygl"].Port == nil || *gotCfgs["shyjj/qygl"].Port != port {
		t.Fatalf("projects round trip failed: %+v", gotCfgs)
	}
}

func TestStorePermissions(t *testing.T) {
	if _, err := os.Stat("/dev/null"); err != nil {
		t.Skip("no unix fs")
	}
	dir := testenv.TempDir(t)
	s, _ := NewStore(dir)
	if err := s.Ensure(); err != nil {
		t.Fatal(err)
	}
	set := DefaultSettings()
	if err := s.SaveSettings(set); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(s.SettingsPath())
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != configFilePerm {
		t.Fatalf("settings perm = %o, want %o", info.Mode().Perm(), configFilePerm)
	}
}

func TestStoreRejectsInvalidConfig(t *testing.T) {
	dir := testenv.TempDir(t)
	s, _ := NewStore(dir)

	bad := DefaultSettings()
	bad.Folders = []Folder{{ID: "bad id", Path: filepath.Join(os.TempDir(), "x")}}
	if err := s.SaveSettings(bad); err == nil {
		t.Fatal("expected folder id validation failure")
	}
	bad = DefaultSettings()
	bad.Folders = []Folder{{ID: "ok", Path: "relative"}}
	if err := s.SaveSettings(bad); err == nil {
		t.Fatal("expected absolute folder path validation failure")
	}

	if err := s.SaveProjects(ProjectConfigs{"../escape": {}}); err == nil {
		t.Fatal("expected project id validation failure")
	}
	port := 70000
	if err := s.SaveProjects(ProjectConfigs{"ok/p": {Port: &port}}); err == nil {
		t.Fatal("expected port validation failure")
	}
}

func TestStoreDetectsCorruptConfig(t *testing.T) {
	dir := testenv.TempDir(t)
	s, _ := NewStore(dir)
	if err := os.WriteFile(s.SettingsPath(), []byte("{not json"), configFilePerm); err != nil {
		t.Fatal(err)
	}
	_, err := s.LoadSettings()
	var ce *ConfigError
	if !errors.As(err, &ce) {
		t.Fatalf("expected ConfigError, got %v", err)
	}
}

func TestProjectRuntimeDirCannotEscape(t *testing.T) {
	s, _ := NewStore(testenv.TempDir(t))
	if _, err := s.ProjectRuntimeDir("../escape"); err == nil {
		t.Fatal("expected escape rejection")
	}
	dir, err := s.ProjectRuntimeDir("shyjj/qygl")
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(s.Root(), "runtime", "shyjj", "qygl")
	if dir != want {
		t.Fatalf("runtime dir = %q, want %q", dir, want)
	}
}

func TestAuditLogAppends(t *testing.T) {
	s, _ := NewStore(testenv.TempDir(t))
	if err := s.SaveSettings(DefaultSettings()); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveSettings(DefaultSettings()); err != nil {
		t.Fatal(err)
	}
	body, err := os.ReadFile(filepath.Join(s.Root(), changeLogFileName))
	if err != nil {
		t.Fatal(err)
	}
	if count := bytes.Count(body, []byte("\n")); count != 2 {
		t.Fatalf("change log lines = %d, want 2", count)
	}
}
