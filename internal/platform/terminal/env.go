package terminal

import "strings"

// PersonEnv is the environment a person's own shell is started with: the host's,
// minus what only the host is meant to hold. The shell is not a tool the model
// drives, so the provider keys and the host's own settings stay behind.
func PersonEnv(env []string) []string {
	out := make([]string, 0, len(env))
	keptTerm := false
	for _, kv := range env {
		key, _, _ := strings.Cut(kv, "=")
		key = strings.ToUpper(key)
		if strings.HasPrefix(key, "REASONIX_") || strings.HasSuffix(key, "_API_KEY") {
			continue
		}
		// A GUI-launched app inherits no TERM, or "dumb". Both make zsh echo
		// DEL as a blank instead of an erase sequence, so supply a real one.
		if key == "TERM" {
			rest := strings.TrimSpace(kv[len("TERM="):])
			if rest == "" || strings.EqualFold(rest, "dumb") {
				continue
			}
			keptTerm = true
		}
		out = append(out, kv)
	}
	if !keptTerm {
		out = append(out, termEnv)
	}
	return out
}

// termEnv is what an xterm.js screen can render. Without it a GUI-launched
// zsh echoes DEL as a bare space, leaving the screen out of step with the
// line the shell actually received.
const termEnv = "TERM=xterm-256color"
