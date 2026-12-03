//go:build darwin || linux

package sysproxy

import (
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"time"
)

// settings is what the OS says about proxies: at most one proxy per scheme,
// and the hosts that are told to bypass them.
type settings struct {
	http   *url.URL
	https  *url.URL
	socks  *url.URL
	bypass []string
}

// forURL picks the proxy that applies to target, or nil for a direct
// connection. An https request rides the https proxy when the OS named one and
// the http proxy otherwise: both are CONNECT proxies in practice, and a
// machine that configured only one of them means it for both.
func (s settings) forURL(target *url.URL) *url.URL {
	if target == nil {
		return nil
	}
	if exceptionsBypassed(target.Hostname(), s.bypass) {
		return nil
	}
	switch strings.ToLower(target.Scheme) {
	case "https":
		switch {
		case s.https != nil:
			return s.https
		case s.http != nil:
			return s.http
		default:
			return s.socks
		}
	default:
		if s.http != nil {
			return s.http
		}
		return s.socks
	}
}

// exceptionsBypassed reports whether host matches one of the OS's bypass
// entries. They are written the way the OS writes them: a domain suffix
// ("*.corp.local"), an exact host, or an address prefix ("169.254/16").
func exceptionsBypassed(host string, exceptions []string) bool {
	host = strings.ToLower(strings.TrimSpace(host))
	if host == "" {
		return false
	}
	for _, e := range exceptions {
		e = strings.ToLower(strings.TrimSpace(e))
		if e == "" {
			continue
		}
		if strings.HasPrefix(e, "*.") {
			if host == e[2:] || strings.HasSuffix(host, e[1:]) {
				return true
			}
			continue
		}
		if strings.Contains(e, "/") {
			if addr, err := netip.ParseAddr(host); err == nil {
				if prefix, err := netip.ParsePrefix(e); err == nil && prefix.Contains(addr) {
					return true
				}
			}
			continue
		}
		if host == e {
			return true
		}
	}
	return false
}

// hosts lists the host:port of every proxy the settings name, whatever
// protocol each one is for. It is what a caller needs to know which local
// ports the machine's own traffic goes through.
func (s settings) hosts() []string {
	var hostports []string
	for _, u := range []*url.URL{s.http, s.https, s.socks} {
		if u == nil {
			continue
		}
		hostports = append(hostports, u.Host)
	}
	return hostports
}

// The system's proxy settings change rarely and are read by a process, so
// they are read once and kept for a while: a download asks for the proxy on
// every request, and starting a process per request would cost more than the
// answer is worth.
const settingsTTL = time.Minute

var (
	settingsMu sync.Mutex
	cached     settings
	cachedAt   time.Time
	cachedOK   bool
)

// cachedSystemSettings returns the OS's proxy settings, reading them at most
// once a minute.
func cachedSystemSettings(read func() settings) settings {
	settingsMu.Lock()
	defer settingsMu.Unlock()
	if cachedOK && time.Since(cachedAt) < settingsTTL {
		return cached
	}
	cached = read()
	cachedAt = time.Now()
	cachedOK = true
	return cached
}
