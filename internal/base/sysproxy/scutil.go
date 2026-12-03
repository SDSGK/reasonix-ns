//go:build darwin

package sysproxy

import (
	"net"
	"net/url"
	"strconv"
	"strings"
)

// parseScutilSettings reads the proxy settings out of `scutil --proxy`.
// It is a dictionary of "<Kind>Enable", "<Kind>Proxy" and "<Kind>Port"
// keys, plus an "ExceptionsList" array whose elements are indexed ("0 :
// *.local").
func parseScutilSettings(out string) settings {
	keys := map[string]string{}
	var exceptions []string
	for line := range strings.SplitSeq(out, "\n") {
		k, v, ok := strings.Cut(line, " : ")
		if !ok {
			continue
		}
		k, v = strings.TrimSpace(k), strings.TrimSpace(v)
		if _, err := strconv.Atoi(k); err == nil {
			exceptions = append(exceptions, v)
			continue
		}
		keys[k] = v
	}
	return settings{
		http:   scutilProxy(keys, "HTTP", "http"),
		https:  scutilProxy(keys, "HTTPS", "http"),
		socks:  scutilProxy(keys, "SOCKS", "socks5"),
		bypass: exceptions,
	}
}

// scutilProxy builds the proxy one kind names, or nil when the OS has it off.
func scutilProxy(keys map[string]string, kind, scheme string) *url.URL {
	if keys[kind+"Enable"] != "1" {
		return nil
	}
	host, port := keys[kind+"Proxy"], keys[kind+"Port"]
	if host == "" || port == "" {
		return nil
	}
	return &url.URL{Scheme: scheme, Host: net.JoinHostPort(host, port)}
}
