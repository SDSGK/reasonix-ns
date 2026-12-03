package sysproxy

import "net/url"

// ForURL resolves the OS-level proxy for target: the static proxy, the
// PAC result or the auto-detected route the machine is set to use. It
// returns nil when no proxy applies, so the caller falls back to a direct
// connection.
func ForURL(target *url.URL) (*url.URL, error) {
	return systemProxyFor(target), nil
}

// SystemProxyHosts lists the host:port of every proxy the machine has turned
// on, whatever protocol each one is for. It is what a caller needs to know
// which local ports the machine's own traffic goes through: a command that
// can reach those ports can hand its traffic to a proxy instead of to us.
func SystemProxyHosts() []string {
	return systemProxyHosts()
}
