package console

// port_sync.go writes a changed port back to the file that declared it, so
// the galaxy's port field and the project's own config never disagree. A port
// the scanner never found in a file is left alone — we must not inject a
// server block into a config that had none.

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"reasonix/internal/base/fileutil"
)

var (
	// A Vite config uses `port: 5173` inside its server block. Replacing the
	// number in place keeps the rest of the file (plugins, aliases) untouched.
	portSyncViteRE  = regexp.MustCompile(`(\bport\s*:\s*)(\d{2,5})`)
	portSyncPropsRE = regexp.MustCompile(`(?m)^([ \t]*server\.port[ \t]*=[ \t]*)(\d{2,5})`)
	portSyncYamlRE  = regexp.MustCompile(`(?m)^([ \t]+port:[ \t]*)(\d{2,5})`)
)

// SetDeclaredPort writes port into the config file that declared it and
// returns the rewritten view (with Port cleared so the next scan re-reads the
// file). It refuses when no declaring file exists, so the UI cannot claim a
// sync that did not happen.
func SetDeclaredPort(p Project, port int) error {
	if port < 1 || port > 65535 {
		return fmt.Errorf("console: invalid port %d", port)
	}
	if p.Dir == "" {
		return fmt.Errorf("console: project has no directory to sync a port")
	}
	replacement := []byte("${1}" + strconv.Itoa(port))

	switch {
	case p.Type == TypeWeb || p.Web != nil:
		for _, name := range scanViteConfigs {
			path := filepath.Join(p.Dir, name)
			body, err := os.ReadFile(path)
			if err != nil {
				continue
			}
			if !portSyncViteRE.Match(body) {
				continue
			}
			out := portSyncViteRE.ReplaceAll(body, replacement)
			if err := fileutil.AtomicWriteFile(path, out, 0o644); err != nil {
				return err
			}
			return nil
		}
		return fmt.Errorf("console: no vite.config with a port to update in %s", p.Dir)
	case p.Type == TypeBoot || p.Type == TypeTomcat || p.Type == TypeWebRoot:
		resources := filepath.Join(p.Dir, "src", "main", "resources")
		props := filepath.Join(resources, "application.properties")
		if body, err := os.ReadFile(props); err == nil && portSyncPropsRE.Match(body) {
			out := portSyncPropsRE.ReplaceAll(body, replacement)
			if err := fileutil.AtomicWriteFile(props, out, 0o644); err != nil {
				return err
			}
			return nil
		}
		for _, name := range []string{"application.yml", "application.yaml"} {
			path := filepath.Join(resources, name)
			body, err := os.ReadFile(path)
			if err != nil || !portSyncYamlRE.Match(body) {
				continue
			}
			out := portSyncYamlRE.ReplaceAll(body, replacement)
			if err := fileutil.AtomicWriteFile(path, out, 0o644); err != nil {
				return err
			}
			return nil
		}
		return fmt.Errorf("console: no config with a server.port to update in %s", p.Dir)
	default:
		return fmt.Errorf("console: don't know how to sync a port for type %s", strings.TrimSpace(string(p.Type)))
	}
}
