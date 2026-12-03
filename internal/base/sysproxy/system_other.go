//go:build !windows && !darwin && !linux

package sysproxy

import "net/url"

// systemProxyFor has no OS proxy source on this platform: the settings a
// user can change live in the environment, which the caller reads on its own.
// The unused Windows helpers keep one cross-platform file.
func systemProxyFor(target *url.URL) *url.URL {
	_ = parseProxyList
	_ = bypassed
	return nil
}

// systemProxyHosts has no OS proxy source on this platform either.
func systemProxyHosts() []string { return nil }
