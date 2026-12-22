package testenv

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"reasonix/internal/base/testscope"
)

func TestIsolateUserStateRedirectsAndRestoresCallerEnvironment(t *testing.T) {
	callerHome := t.TempDir()
	callerEnvironment := map[string]string{
		"HOME":                callerHome,
		"USERPROFILE":         callerHome,
		"XDG_CONFIG_HOME":     filepath.Join(callerHome, "caller-config"),
		"XDG_CACHE_HOME":      filepath.Join(callerHome, "caller-xdg-cache"),
		"XDG_STATE_HOME":      filepath.Join(callerHome, "caller-xdg-state"),
		"AppData":             filepath.Join(callerHome, "caller-appdata"),
		"LocalAppData":        filepath.Join(callerHome, "caller-local-appdata"),
		"REASONIX_HOME":       filepath.Join(callerHome, "explicit-reasonix-home"),
		"REASONIX_STATE_HOME": filepath.Join(callerHome, "caller-state"),
		"REASONIX_CACHE_HOME": filepath.Join(callerHome, "caller-cache"),
		"REASONIX_TEST_HOME":  filepath.Join(callerHome, "caller-test-home"),
	}
	for key, value := range callerEnvironment {
		t.Setenv(key, value)
	}

	cleanup, err := IsolateUserState()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(cleanup)
	isolateHome := os.Getenv("HOME")
	if isolateHome == "" || isolateHome == callerHome {
		t.Fatalf("HOME = %q, want a disposable home distinct from caller %q", isolateHome, callerHome)
	}
	if rel, err := filepath.Rel(os.TempDir(), isolateHome); err != nil || filepath.IsAbs(rel) || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
		t.Fatalf("isolated home %q is not contained by the OS temp dir %q", isolateHome, os.TempDir())
	}
	if rel, err := filepath.Rel(callerHome, isolateHome); err == nil && !filepath.IsAbs(rel) && rel != ".." && !strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
		t.Fatalf("isolated home %q must not be inside the caller home %q", isolateHome, callerHome)
	}
	wantIsolatedEnvironment := map[string]string{
		"HOME":               isolateHome,
		"REASONIX_TEST_HOME": isolateHome,
		"USERPROFILE":        isolateHome,
		"XDG_CONFIG_HOME":    filepath.Join(isolateHome, ".config"),
		"XDG_CACHE_HOME":     filepath.Join(isolateHome, ".cache"),
		"XDG_STATE_HOME":     filepath.Join(isolateHome, ".local", "state"),
		"AppData":            filepath.Join(isolateHome, "AppData", "Roaming"),
		"LocalAppData":       filepath.Join(isolateHome, "AppData", "Local"),
	}
	for key, want := range wantIsolatedEnvironment {
		if got := os.Getenv(key); got != want {
			t.Errorf("%s inside isolated test process = %q, want %q", key, got, want)
		}
	}
	for _, key := range []string{"REASONIX_HOME", "REASONIX_STATE_HOME", "REASONIX_CACHE_HOME"} {
		if _, ok := os.LookupEnv(key); ok {
			t.Fatalf("%s remained set inside isolated test process", key)
		}
	}

	cleanup()
	for key, want := range callerEnvironment {
		if got := os.Getenv(key); got != want {
			t.Errorf("%s after cleanup = %q, want %q", key, got, want)
		}
	}
	if _, err := os.Stat(isolateHome); !os.IsNotExist(err) {
		t.Fatalf("isolated home still exists after cleanup: %v", err)
	}
}

func TestIsolateUserStateRestoresUnsetTestHomeAndNestedScopes(t *testing.T) {
	callerScope := testscope.Home()
	t.Setenv("REASONIX_TEST_HOME", "")
	if err := os.Unsetenv("REASONIX_TEST_HOME"); err != nil {
		t.Fatal(err)
	}
	cleanup, err := IsolateUserState()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(cleanup)
	outer := os.Getenv("REASONIX_TEST_HOME")
	if got := testscope.Home(); got != outer {
		t.Fatalf("installed scope = %q, want %q", got, outer)
	}
	nestedCleanup, err := IsolateUserState()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(nestedCleanup)
	inner := os.Getenv("REASONIX_TEST_HOME")
	if inner == "" || inner == outer {
		t.Fatalf("nested test home = %q, outer = %q", inner, outer)
	}
	if got := testscope.Home(); got != inner {
		t.Fatalf("nested scope = %q, want %q", got, inner)
	}
	nestedCleanup()
	if got := os.Getenv("REASONIX_TEST_HOME"); got != outer {
		t.Fatalf("restored test home = %q, want %q", got, outer)
	}
	if got := testscope.Home(); got != outer {
		t.Fatalf("restored scope = %q, want %q", got, outer)
	}
	if _, err := os.Stat(inner); !os.IsNotExist(err) {
		t.Fatalf("nested test home remains after cleanup: %v", err)
	}
	cleanup()
	cleanup()
	if got := testscope.Home(); got != callerScope {
		t.Fatalf("scope after cleanup = %q, want %q", got, callerScope)
	}
	if _, ok := os.LookupEnv("REASONIX_TEST_HOME"); ok {
		t.Fatal("test home remained set after cleanup")
	}
	if _, err := os.Stat(outer); !os.IsNotExist(err) {
		t.Fatalf("test home remains after cleanup: %v", err)
	}
}

// TestIsolateUserStateCleansUpOnInterrupt drives a helper process through
// SIGTERM and verifies the scratch home is removed and the exit status is the
// conventional 128+signal. A real signal cannot be sent to the test process
// itself, so the guard is exercised in a child.
func TestIsolateUserStateCleansUpOnInterrupt(t *testing.T) {
	const helperEnv = "REASONIX_TEST_INTERRUPT_HELPER"
	const marker = "REASONIX_TEST_HOME_PATH="

	if os.Getenv(helperEnv) == "1" {
		cleanup, err := IsolateUserState()
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		stopSignals := watchInterrupt(cleanup)
		_ = stopSignals
		fmt.Println(marker + os.Getenv("HOME"))
		// Sleep, not select{}, so the runtime's deadlock detector stays quiet
		// while the parent decides when to interrupt us.
		time.Sleep(time.Minute)
		return
	}

	cmd := exec.Command(os.Args[0], "-test.run=^TestIsolateUserStateCleansUpOnInterrupt$")
	cmd.Env = append(os.Environ(), helperEnv+"=1")
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if cmd.ProcessState == nil {
			_ = cmd.Process.Kill()
			_ = cmd.Wait()
		}
	})

	home := ""
	scanner := bufio.NewScanner(stdout)
	for scanner.Scan() {
		if line := scanner.Text(); strings.HasPrefix(line, marker) {
			home = strings.TrimPrefix(line, marker)
			break
		}
	}
	if home == "" {
		t.Fatalf("helper did not report its home (scanner err: %v)", scanner.Err())
	}
	if _, err := os.Stat(home); err != nil {
		t.Fatalf("helper home %q must exist before interrupt: %v", home, err)
	}

	if err := cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	waitErr := cmd.Wait()
	var exitErr *exec.ExitError
	if !errors.As(waitErr, &exitErr) || exitErr.ExitCode() != 143 {
		t.Fatalf("helper exit = %v, want signal exit 143", waitErr)
	}
	if _, err := os.Stat(home); !os.IsNotExist(err) {
		t.Fatalf("scratch home %q survived SIGTERM: %v", home, err)
	}
}
