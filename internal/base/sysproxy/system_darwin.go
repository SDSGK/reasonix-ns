//go:build darwin

package sysproxy

import (
	"context"
	"net/url"
	"os/exec"
	"time"
)

// scutilPath is the one binary that reports the system's proxy settings.
const scutilPath = "/usr/sbin/scutil"

// scutilTimeout bounds the read: a machine whose scutil hangs must not hold
// a download's first request open.
const scutilTimeout = 3 * time.Second

// systemProxyFor resolves the macOS system proxy for target.
func systemProxyFor(target *url.URL) *url.URL {
	if target == nil {
		return nil
	}
	return cachedSystemSettings(readScutilSettings).forURL(target)
}

// readScutilSettings asks the OS what its proxies are.
func readScutilSettings() settings {
	ctx, cancel := context.WithTimeout(context.Background(), scutilTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, scutilPath, "--proxy").Output()
	if err != nil {
		return settings{}
	}
	return parseScutilSettings(string(out))
}

// The scutil parsing itself lives in scutil.go, which is built here so the
// one place that knows the format is the one place that reads it.

// systemProxyHosts lists the host:port of every proxy the machine has turned
// on, so a caller can tell which local ports its own traffic goes through.
func systemProxyHosts() []string {
	return cachedSystemSettings(readScutilSettings).hosts()
}
