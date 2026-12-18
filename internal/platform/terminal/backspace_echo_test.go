package terminal

import (
	"encoding/hex"
	"os"
	"strings"
	"testing"
	"time"
)

// An app launched from a GUI has no TERM. The shell it opens for the person
// must still erase on Backspace rather than leave a blank, or the screen and
// the line the shell actually receives silently disagree. This drives a real
// zsh through a real PTY to hold that behaviour still.
func TestVerifyBackspaceViaPersonEnv(t *testing.T) {
	guiEnv := PersonEnv([]string{"PATH=" + os.Getenv("PATH"), "HOME=" + os.Getenv("HOME")})
	hasTerm := false
	for _, kv := range guiEnv {
		if strings.HasPrefix(kv, "TERM=") {
			hasTerm = true
		}
	}
	if !hasTerm {
		t.Fatal("PersonEnv did not add a TERM")
	}
	// This drives a real zsh because it is the shell whose no-TERM echo was the
	// bug. Linux and Windows runners have no /bin/zsh, so there is nothing to
	// exercise there — skip rather than fail the whole suite on a missing shell.
	if _, err := os.Stat("/bin/zsh"); err != nil {
		t.Skip("no /bin/zsh on this platform; the zsh echo case is macOS-only")
	}

	m := NewManager()
	defer m.CloseAll()
	s, err := m.Open(Options{Shell: "/bin/zsh", Name: "zsh", Env: guiEnv})
	if err != nil {
		t.Fatal(err)
	}
	sub := s.Subscribe()
	time.Sleep(200 * time.Millisecond)
	_ = s.Write([]byte("npm run"))
	time.Sleep(200 * time.Millisecond)
	for {
		select {
		case <-sub.Output:
		default:
			goto done
		}
	}
done:
	_ = s.Write([]byte("\x7f\x7f\x7f"))
	time.Sleep(300 * time.Millisecond)
	collected := []byte{}
	for {
		select {
		case chunk := <-sub.Output:
			collected = append(collected, chunk...)
		default:
			echo := hex.EncodeToString(collected)
			t.Logf("zsh via PersonEnv DEL echo = %s", echo)
			if !strings.Contains(echo, "082008") {
				t.Fatalf("DEL not echoed as \\b \\b erase: %s", echo)
			}
			if echo == "202020" {
				t.Fatal("DEL still echoed as bare spaces")
			}
			return
		}
	}
}
