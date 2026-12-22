package console

import (
	"net"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
)

func procTestPort(t *testing.T) (int, net.Listener) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	return ln.Addr().(*net.TCPAddr).Port, ln
}

func TestProcBuildLaunchArgsBoot(t *testing.T) {
	dir := testenv.TempDir(t)
	jar := filepath.Join(dir, "target", "app-1.0.jar")
	if err := os.MkdirAll(filepath.Dir(jar), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(jar, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	port := 8080
	p := Project{Dir: dir, Mode: ModeBoot, Port: &port, VMArgs: `-Xmx1g "-Dk=a b"`, ProgramArgs: "--spring.profiles.active=dev"}
	set := DefaultSettings()
	jdk := filepath.Join(dir, "jdk")
	set.JDKs = map[string]string{"default": jdk}
	set.DefaultJDK = "default"
	l := procBuildLaunchArgs(p, set)
	if runtime.GOOS != "windows" && l.Cmd != filepath.Join(jdk, "bin", "java") {
		t.Fatalf("cmd = %q", l.Cmd)
	}
	want := []string{"-Xmx1g", "-Dk=a b", "-jar", jar, "--spring.profiles.active=dev"}
	if !reflect.DeepEqual(l.Args, want) {
		t.Fatalf("args = %#v, want %#v", l.Args, want)
	}
	if !strings.Contains(strings.Join(l.Env, "\n"), "JAVA_HOME="+jdk) {
		t.Fatalf("missing JAVA_HOME: %#v", l.Env)
	}
}

func TestProcBuildLaunchArgsTomcatAndWebRoot(t *testing.T) {
	set := DefaultSettings()
	set.TomcatHome = "/opt/tomcat"
	for _, mode := range []ProjectMode{ModeTomcat, ModeWebRoot} {
		l := procBuildLaunchArgs(Project{Dir: "/app", Mode: mode}, set)
		script := "catalina.sh"
		if runtime.GOOS == "windows" {
			script = "catalina.bat"
		}
		if l.Cmd != filepath.Join("/opt/tomcat", "bin", script) {
			t.Fatalf("mode %s cmd = %q", mode, l.Cmd)
		}
		if !reflect.DeepEqual(l.Args, []string{"run"}) {
			t.Fatalf("mode %s args = %#v", mode, l.Args)
		}
	}
}

func TestProcBuildLaunchArgsWeb(t *testing.T) {
	port := 5173
	p := Project{Dir: "/app", Mode: ModeWeb, Port: &port, Web: &WebInfo{DevScript: "dev:vite"}}
	set := DefaultSettings()
	set.NodeHome = "/opt/node"
	l := procBuildLaunchArgs(p, set)
	if l.Cmd == "" || !strings.Contains(filepath.ToSlash(l.Cmd), "npm") {
		t.Fatalf("cmd = %q", l.Cmd)
	}
	want := []string{"run", "dev:vite", "--", "--port", "5173", "--strictPort"}
	if !reflect.DeepEqual(l.Args, want) {
		t.Fatalf("args = %#v, want %#v", l.Args, want)
	}
	l2 := procBuildLaunchArgs(Project{Dir: "/app", Mode: ModeWeb}, set)
	if !reflect.DeepEqual(l2.Args, []string{"run", "dev"}) {
		t.Fatalf("args(no port) = %#v", l2.Args)
	}
}

// A GUI-launched host has a clean PATH with no nvm initialization. When npm
// lives on PATH but NodeHome is unset, the launch must still resolve npm to an
// absolute path instead of handing a bare "npm" to exec (which fails with
// "executable file not found in $PATH").
func TestProcBuildLaunchArgsWebResolvesNpmFromPath(t *testing.T) {
	dir := testenv.TempDir(t)
	npm := filepath.Join(dir, procCmdName("npm"))
	node := filepath.Join(dir, procExeName("node"))
	for _, path := range []string{npm, node} {
		if err := os.WriteFile(path, []byte("stub"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	p := Project{Dir: "/app", Mode: ModeWeb, Web: &WebInfo{DevScript: "dev"}}
	l := procBuildLaunchArgs(p, DefaultSettings())
	if l.Cmd != npm {
		t.Fatalf("cmd = %q, want the npm resolved from PATH %q", l.Cmd, npm)
	}
	if !strings.Contains(strings.Join(l.Env, "\n"), "PATH="+dir+string(os.PathListSeparator)) {
		t.Fatalf("env PATH does not carry the node bin dir: %#v", l.Env)
	}
}

// npm and node can live in different directories (homebrew npm, /usr/local
// node). Both directories must be prepended — resolving npm alone leaves its
// #!/usr/bin/env node script unable to find node.
func TestProcBuildLaunchArgsWebPackageManager(t *testing.T) {
	port := 5173
	cases := []struct {
		manager  string
		wantCmd  string
		wantArgs []string
	}{
		{"npm", "npm", []string{"run", "dev", "--", "--port", "5173", "--strictPort"}},
		{"pnpm", "pnpm", []string{"run", "dev", "--", "--port", "5173", "--strictPort"}},
		{"yarn", "yarn", []string{"run", "dev", "--port", "5173", "--strictPort"}},
		{"bun", "bun", []string{"run", "dev", "--", "--port", "5173", "--strictPort"}},
		{"cnpm", "cnpm", []string{"run", "dev", "--", "--port", "5173", "--strictPort"}},
	}
	for _, tc := range cases {
		t.Run(tc.manager, func(t *testing.T) {
			p := Project{Dir: "/app", Mode: ModeWeb, Port: &port,
				Web: &WebInfo{DevScript: "dev", PackageManager: tc.manager}}
			// No runner on PATH: the bare name is kept. We assert command and args,
			// not the resolved absolute path.
			l := procBuildLaunchArgs(p, DefaultSettings())
			if !strings.HasSuffix(l.Cmd, tc.wantCmd) {
				t.Fatalf("cmd = %q, want suffix %q", l.Cmd, tc.wantCmd)
			}
			if !reflect.DeepEqual(l.Args, tc.wantArgs) {
				t.Fatalf("args = %#v, want %#v", l.Args, tc.wantArgs)
			}
		})
	}
}

func TestProcBuildEnvWebPrefersBothNpmAndNodeDirs(t *testing.T) {
	npmDir := testenv.TempDir(t)
	nodeDir := testenv.TempDir(t)
	if err := os.WriteFile(filepath.Join(npmDir, procCmdName("npm")), []byte("stub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(nodeDir, procExeName("node")), []byte("stub"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", npmDir+string(os.PathListSeparator)+nodeDir+string(os.PathListSeparator)+os.Getenv("PATH"))
	env := procBuildEnv(Project{Mode: ModeWeb}, DefaultSettings())
	joined := strings.Join(env, "\n")
	for _, dir := range []string{npmDir, nodeDir} {
		if !strings.Contains(joined, "PATH="+dir+string(os.PathListSeparator)) &&
			!strings.Contains(joined, string(os.PathListSeparator)+dir+string(os.PathListSeparator)) {
			t.Fatalf("env PATH missing %q: %#v", dir, env)
		}
	}
}

func TestProcBuildLaunchArgsImmutability(t *testing.T) {
	p := Project{Dir: "/app", Mode: ModeTomcat}
	set := DefaultSettings()
	set.TomcatHome = "/t"
	before := p
	procBuildLaunchArgs(p, set)
	if !reflect.DeepEqual(p, before) {
		t.Fatal("procBuildLaunchArgs mutated its input")
	}
	if l := procBuildLaunchArgs(Project{Dir: "/app", Mode: ""}, set); l.Cmd != "" {
		t.Fatalf("empty mode should yield empty launch, got %#v", l)
	}
}

func TestProcWrapPreLaunch(t *testing.T) {
	base := procLaunch{Cmd: "/opt/node/bin/npm", Args: []string{"run", "dev", "--", "--port", "5173"}, Dir: "/app", Env: []string{"PATH=/usr/bin"}}
	// No script: launch is unchanged.
	got := procWrapPreLaunch(base, "  ")
	if !reflect.DeepEqual(got, base) {
		t.Fatalf("empty script changed launch: %#v", got)
	}
	if runtime.GOOS == "windows" {
		l := procWrapPreLaunch(base, "nvm use 18")
		if l.Cmd != "cmd.exe" || !strings.Contains(l.Args[1], "nvm use 18 && ") {
			t.Fatalf("windows wrap = %#v", l)
		}
		return
	}
	l := procWrapPreLaunch(base, "source ~/.nvm/nvm.sh && nvm use 18")
	if l.Cmd != "bash" || len(l.Args) != 2 || l.Args[0] != "-c" {
		t.Fatalf("wrap cmd/args = %q %#v", l.Cmd, l.Args)
	}
	script := l.Args[1]
	if !strings.HasPrefix(script, "source ~/.nvm/nvm.sh && nvm use 18\n") {
		t.Fatalf("script does not start with the pre-launch command: %q", script)
	}
	if !strings.Contains(script, "exec ") || !strings.Contains(script, "'/opt/node/bin/npm' 'run' 'dev' '--' '--port' '5173'") {
		t.Fatalf("script does not exec the quoted service: %q", script)
	}
	if !reflect.DeepEqual(l.Dir, base.Dir) || !reflect.DeepEqual(l.Env, base.Env) {
		t.Fatal("wrap changed dir/env")
	}
}

func TestProcBuildLaunchArgsWithPreLaunch(t *testing.T) {
	port := 5173
	p := Project{Dir: "/app", Mode: ModeWeb, Port: &port, Web: &WebInfo{DevScript: "dev"}, PreLaunchCommand: "nvm use 18"}
	l := procBuildLaunchArgs(p, DefaultSettings())
	if runtime.GOOS != "windows" && (l.Cmd != "bash" || !strings.Contains(l.Args[1], "nvm use 18")) {
		t.Fatalf("pre-launch not folded into web launch: %q %#v", l.Cmd, l.Args)
	}
}

func TestProcTokenize(t *testing.T) {
	got := procTokenize(`-Xmx512m "-Dk=a b" -jar 'c d'`)
	want := []string{"-Xmx512m", "-Dk=a b", "-jar", "c d"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %#v, want %#v", got, want)
	}
}

func TestProcProcessFileRoundTrip(t *testing.T) {
	dir := testenv.TempDir(t)
	info := procProcessInfo{PID: 1234, Mode: "boot", Port: 8080, StartedAt: "2026-01-01T00:00:00Z", Cmd: "java", Args: []string{"-jar", "a.jar"}}
	if err := procWriteProcess(dir, info); err != nil {
		t.Fatal(err)
	}
	body, err := os.ReadFile(procProcessPath(dir))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(body), `"pid": 1234`) {
		t.Fatalf("process.json body = %s", body)
	}
	got, err := procReadProcess(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(*got, info) {
		t.Fatalf("got %#v, want %#v", *got, info)
	}
	if err := procRemoveProcess(dir); err != nil {
		t.Fatal(err)
	}
	if got, err := procReadProcess(dir); err != nil || got != nil {
		t.Fatalf("after remove: got %#v err %v", got, err)
	}
}

func TestProcParseNetstatListening(t *testing.T) {
	out := "  TCP    0.0.0.0:8080    0.0.0.0:0    LISTENING    1234\n" +
		"  TCP    [::]:8080       [::]:0        LISTENING    1234\n" +
		"  TCP    0.0.0.0:8081    0.0.0.0:0    LISTENING    9999\n" +
		"  TCP    0.0.0.0:8080    1.2.3.4:9    ESTABLISHED  5555\n"
	got := procParseNetstatListening(out, 8080)
	if !reflect.DeepEqual(got, []int{1234}) {
		t.Fatalf("got %#v", got)
	}
	if got := procParseNetstatListening(out, 70000); len(got) != 0 {
		t.Fatalf("invalid port: %#v", got)
	}
}

func TestProcParseLSOF(t *testing.T) {
	got := procParseLSOF("234\n12\n234\n\n  45  \n")
	if !reflect.DeepEqual(got, []int{12, 45, 234}) {
		t.Fatalf("got %#v", got)
	}
}

func TestPortOwnersAndPingRealListener(t *testing.T) {
	port, ln := procTestPort(t)
	defer ln.Close()
	up, err := Ping(port)
	if err != nil || !up {
		t.Fatalf("Ping listening port = %v, %v", up, err)
	}
	owners, err := PortOwners(port)
	if err != nil {
		t.Fatalf("PortOwners: %v", err)
	}
	if runtime.GOOS != "windows" && len(owners) > 0 {
		found := false
		for _, pid := range owners {
			if pid == os.Getpid() {
				found = true
			}
		}
		if !found {
			t.Fatalf("owners %v does not contain self pid %d", owners, os.Getpid())
		}
	}
	if _, err := PortOwners(0); err == nil {
		t.Fatal("PortOwners(0) should error")
	}
	if _, err := Ping(70000); err == nil {
		t.Fatal("Ping(70000) should error")
	}
}

func TestProcSysProcAttrDetached(t *testing.T) {
	attr := procSysProcAttr()
	if attr == nil {
		t.Fatal("nil SysProcAttr")
	}
	v := reflect.ValueOf(attr).Elem()
	if runtime.GOOS == "windows" {
		f := v.FieldByName("CreationFlags")
		if !f.IsValid() || f.Uint()&procCreateNewProcessGroup == 0 {
			t.Fatalf("CreationFlags = %#x", f.Uint())
		}
	} else {
		f := v.FieldByName("Setsid")
		if !f.IsValid() || !f.Bool() {
			t.Fatal("Setsid not enabled")
		}
	}
}

func TestProcSpawnAndKillTree(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell sleep test is unix-only")
	}
	dir := testenv.TempDir(t)
	l := procLaunch{Cmd: "/bin/sh", Args: []string{"-c", "sleep 60"}, Dir: dir, Env: os.Environ()}
	cmd, err := procSpawnDetached(l, dir)
	if err != nil {
		t.Fatalf("spawn: %v", err)
	}
	pid := cmd.Process.Pid
	if !procAlive(pid) {
		t.Fatal("spawned process not alive")
	}
	if _, err := os.Stat(filepath.Join(dir, procLogFile)); err != nil {
		t.Fatalf("console.log not created: %v", err)
	}
	if err := procStopProcess(pid, 2*time.Second); err != nil {
		t.Fatalf("stop: %v", err)
	}
	// Reap the child so a zombie is not mistaken for a still-running process.
	_, _ = cmd.Process.Wait()
	if procAlive(pid) {
		t.Fatal("process still alive after stop")
	}
}
