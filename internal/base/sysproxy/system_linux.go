//go:build linux

package sysproxy

import (
	"context"
	"net"
	"net/url"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// gsettingsPath is the one binary that reports the desktop's proxy settings.
const gsettingsPath = "/usr/bin/gsettings"

// gsettingsSchema is the GNOME schema that keeps them.
const gsettingsSchema = "org.gnome.system.proxy"

// gsettingsTimeout bounds the read: a machine whose gsettings hangs must not
// hold a download's first request open.
const gsettingsTimeout = 3 * time.Second

// systemProxyFor resolves the desktop's proxy for target.
//
// The settings come from gsettings, which is where a GNOME session keeps the
// proxy its browser already uses. Only the manual mode is read: an automatic
// (PAC) mode needs a JavaScript engine to say what it resolves to.
func systemProxyFor(target *url.URL) *url.URL {
	if target == nil {
		return nil
	}
	return cachedSystemSettings(readGSettings).forURL(target)
}

// readGSettings asks the desktop what its proxies are.
func readGSettings() settings {
	ctx, cancel := context.WithTimeout(context.Background(), gsettingsTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, gsettingsPath, "list-recursively", gsettingsSchema).Output()
	if err != nil {
		return settings{}
	}
	return parseGSettings(string(out))
}

// parseGSettings reads the proxy settings out of `gsettings list-recursively
// org.gnome.system.proxy`. Its lines are "<schema>.<key> <value>", where the
// value is quoted ('manual') or a list (['localhost', '127.0.0.1']).
func parseGSettings(out string) settings {
	values := map[string]string{}
	for line := range strings.SplitSeq(out, "\n") {
		rest, ok := strings.CutPrefix(strings.TrimSpace(line), gsettingsSchema+".")
		if !ok {
			continue
		}
		k, v, ok := strings.Cut(rest, " ")
		if !ok {
			continue
		}
		values[k] = strings.TrimSpace(v)
	}
	if parseGSettingsValue(values["mode"]) != "manual" {
		return settings{}
	}
	return settings{
		http:   gsettingsProxy(values, "http", "http"),
		https:  gsettingsProxy(values, "https", "http"),
		socks:  gsettingsProxy(values, "socks", "socks5"),
		bypass: parseGSettingsList(values["ignore-hosts"]),
	}
}

// gsettingsProxy builds the proxy one kind names, or nil when it is not set.
func gsettingsProxy(values map[string]string, kind, scheme string) *url.URL {
	host := parseGSettingsValue(values[kind+".host"])
	port := parseGSettingsPort(values[kind+".port"])
	if host == "" || port == 0 {
		return nil
	}
	return &url.URL{Scheme: scheme, Host: net.JoinHostPort(host, strconv.Itoa(port))}
}

// parseGSettingsValue reads one gsettings value, which comes back quoted
// ("'127.0.0.1'").
func parseGSettingsValue(out string) string {
	out = strings.TrimSpace(out)
	if len(out) >= 2 && strings.HasPrefix(out, "'") && strings.HasSuffix(out, "'") {
		out = out[1 : len(out)-1]
	}
	return strings.TrimSpace(out)
}

// parseGSettingsPort reads one gsettings port value.
func parseGSettingsPort(out string) int {
	port, err := strconv.Atoi(strings.TrimSpace(out))
	if err != nil || port <= 0 || port > 65535 {
		return 0
	}
	return port
}

// parseGSettingsList reads one gsettings list value, which comes back as
// "['localhost', '127.0.0.1']".
func parseGSettingsList(out string) []string {
	out = strings.TrimSpace(out)
	out = strings.TrimPrefix(out, "[")
	out = strings.TrimSuffix(out, "]")
	var values []string
	for _, part := range strings.Split(out, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		values = append(values, parseGSettingsValue(part))
	}
	return values
}

// The Windows helpers live in the shared file so their parsing can be tested
// on every platform; this one does not read them.
var (
	_ = parseProxyList
	_ = bypassed
)

// systemProxyHosts lists the host:port of every proxy the desktop has turned
// on, so a caller can tell which local ports its own traffic goes through.
func systemProxyHosts() []string {
	return cachedSystemSettings(readGSettings).hosts()
}
