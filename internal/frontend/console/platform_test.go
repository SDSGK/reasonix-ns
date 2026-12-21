package console

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
)

// platformFakeInfo is a minimal os.FileInfo used by the injected stat.
type platformFakeInfo struct {
	name  string
	dir   bool
	size  int64
	mode  os.FileMode
	mtime int64
}

func (i platformFakeInfo) Name() string       { return i.name }
func (i platformFakeInfo) Size() int64        { return i.size }
func (i platformFakeInfo) Mode() os.FileMode  { return i.mode }
func (i platformFakeInfo) ModTime() time.Time { return time.Unix(i.mtime, 0) }
func (i platformFakeInfo) IsDir() bool        { return i.dir }
func (i platformFakeInfo) Sys() any           { return nil }

func TestPlatformFirstExisting(t *testing.T) {
	dir := platformFakeInfo{name: "jdk", dir: true}
	file := platformFakeInfo{name: "java", dir: false}
	cases := []struct {
		name       string
		candidates []string
		stat       func(string) (os.FileInfo, error)
		want       string
	}{
		{
			name:       "first existing dir wins",
			candidates: []string{"/missing/a", "/opt/jdk8", "/opt/jdk17"},
			stat: func(p string) (os.FileInfo, error) {
				if p == "/missing/a" {
					return nil, os.ErrNotExist
				}
				return dir, nil
			},
			want: "/opt/jdk8",
		},
		{
			name:       "files and errors are skipped",
			candidates: []string{"/bin/java", "/broken", "/opt/maven"},
			stat: func(p string) (os.FileInfo, error) {
				switch p {
				case "/bin/java":
					return file, nil
				case "/broken":
					return nil, errors.New("permission denied")
				default:
					return dir, nil
				}
			},
			want: "/opt/maven",
		},
		{
			name:       "blank candidates are skipped",
			candidates: []string{"  ", "", "/home/node/bin"},
			stat: func(p string) (os.FileInfo, error) {
				return dir, nil
			},
			want: "/home/node/bin",
		},
		{
			name:       "nil info is skipped",
			candidates: []string{"/nil", "/ok"},
			stat: func(p string) (os.FileInfo, error) {
				if p == "/nil" {
					return nil, nil
				}
				return dir, nil
			},
			want: "/ok",
		},
		{
			name:       "nothing exists",
			candidates: []string{"/a", "/b"},
			stat: func(string) (os.FileInfo, error) {
				return nil, os.ErrNotExist
			},
			want: "",
		},
		{
			name:       "empty candidates",
			candidates: nil,
			stat: func(string) (os.FileInfo, error) {
				t.Fatal("stat must not be called")
				return nil, nil
			},
			want: "",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := platformFirstExisting(tc.candidates, tc.stat); got != tc.want {
				t.Fatalf("platformFirstExisting() = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestPlatformAppendUnique(t *testing.T) {
	home, err := os.UserHomeDir()
	if err != nil {
		t.Skip("no home dir")
	}
	got := platformAppendUnique(nil,
		"", "  ", "~/jdk", filepath.Join(home, "jdk"), "/opt/jdk", "/opt/jdk",
	)
	// A POSIX-looking path is made absolute against the current drive on
	// Windows, so build the expectation the same way filepath.Abs does.
	absOpt, err := filepath.Abs("/opt/jdk")
	if err != nil {
		t.Fatal(err)
	}
	want := []string{filepath.Join(home, "jdk"), filepath.Clean(absOpt)}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range got {
		if got[i] != want[i] {
			t.Fatalf("candidate[%d] = %q, want %q", i, got[i], want[i])
		}
	}
}

func TestPlatformBinParent(t *testing.T) {
	if runtime.GOOS == "windows" {
		if got := platformBinParent(`C:\Program Files\Apache\maven\bin\mvn.cmd`); got != `C:\Program Files\Apache\maven` {
			t.Fatalf("platformBinParent = %q", got)
		}
		if got := platformBinParent(`C:\Program Files\nodejs\node.exe`); got != `C:\Program Files\nodejs` {
			t.Fatalf("platformBinParent = %q", got)
		}
		return
	}
	if got := platformBinParent("/usr/share/maven/bin/mvn"); got != "/usr/share/maven" {
		t.Fatalf("platformBinParent = %q", got)
	}
}

func TestPlatformResolveJavaHome(t *testing.T) {
	dir := testenv.TempDir(t)
	bin := filepath.Join(dir, "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	java := filepath.Join(bin, platformExeName("java"))
	if err := os.WriteFile(java, []byte("fake"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got := platformResolveJavaHome(java); got != dir {
		t.Fatalf("platformResolveJavaHome(%q) = %q, want %q", java, got, dir)
	}
	if got := platformResolveJavaHome(bin); got != "" {
		t.Fatalf("directory input should be rejected, got %q", got)
	}
}

func TestDetectToolchainShape(t *testing.T) {
	// Isolate from the host environment: no assertion is made about which
	// tools exist, only that the returned snapshot is always well-formed.
	for _, key := range []string{"JAVA_HOME", "MAVEN_HOME", "M2_HOME", "CATALINA_HOME", "TOMCAT_HOME"} {
		t.Setenv(key, "")
	}
	tc := DetectToolchain()
	if tc.JDKs == nil {
		t.Fatal("JDKs must be non-nil")
	}
	for name, home := range tc.JDKs {
		if name == "" || home == "" {
			t.Fatalf("invalid JDK entry %q -> %q", name, home)
		}
	}
	body, err := json.Marshal(tc)
	if err != nil {
		t.Fatal(err)
	}
	var decoded Toolchain
	if err := json.Unmarshal(body, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded.JDKs == nil {
		t.Fatal("round-trip lost JDKs map")
	}
}
