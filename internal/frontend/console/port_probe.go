package console

// A port may be bound by this project started elsewhere; ask the socket what it
// serves before calling it a conflict.

import (
	"crypto/tls"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	portProbeTimeout = 800 * time.Millisecond
	portProbeMaxBody = 64 << 10
)

var (
	pomArtifactRE = regexp.MustCompile(`(?s)<artifactId>\s*([^<\s]+)\s*</artifactId>`)
	pomNameRE     = regexp.MustCompile(`(?s)<name>\s*([^<]+?)\s*</name>`)
)

// projectIdentityNames collects the names a running app is likely to echo in
// its HTML title, body or JSON: package.json name, pom.xml artifact/name and
// the directory name. Generic words are dropped so unrelated apps do not match.
func projectIdentityNames(dir string) []string {
	names := []string{}
	add := func(s string) {
		s = strings.TrimSpace(s)
		if len(s) < 3 {
			return
		}
		low := strings.ToLower(s)
		if genericIdentityNames[low] {
			return
		}
		for _, seen := range names {
			if strings.EqualFold(seen, s) {
				return
			}
		}
		names = append(names, s)
	}
	if body, err := os.ReadFile(filepath.Join(dir, "package.json")); err == nil {
		var pkg struct {
			Name string `json:"name"`
		}
		if json.Unmarshal(body, &pkg) == nil {
			add(pkg.Name)
		}
	}
	if body, err := os.ReadFile(filepath.Join(dir, "pom.xml")); err == nil {
		text := string(body)
		if m := pomArtifactRE.FindStringSubmatch(text); len(m) > 1 {
			add(m[1])
		}
		if m := pomNameRE.FindStringSubmatch(text); len(m) > 1 {
			add(m[1])
		}
	}
	add(filepath.Base(dir))
	return names
}

var genericIdentityNames = map[string]bool{
	"web": true, "app": true, "src": true, "test": true, "main": true,
	"server": true, "client": true, "frontend": true, "backend": true,
	"project": true, "service": true, "api": true, "admin": true,
	"index": true, "root": true, "workspace": true, "localhost": true,
}

func loopbackProbeClient() *http.Client {
	return &http.Client{
		Timeout: portProbeTimeout,
		Transport: &http.Transport{
			// Local dev servers routinely use self-signed certificates.
			TLSClientConfig: &tls.Config{InsecureSkipVerify: true}, //nolint:gosec // loopback only
		},
		CheckRedirect: func(req *http.Request, _ []*http.Request) error {
			u, err := url.Parse(req.URL.String())
			if err != nil || u.Hostname() != "127.0.0.1" && u.Hostname() != "localhost" && u.Hostname() != "::1" {
				return http.ErrUseLastResponse
			}
			return nil
		},
	}
}

func probeLoopback(port int, scheme string) (*http.Response, error) {
	req, err := http.NewRequest(http.MethodGet, scheme+"://127.0.0.1:"+strconv.Itoa(port)+"/", nil)
	if err != nil {
		return nil, err
	}
	res, err := loopbackProbeClient().Do(req)
	if err != nil {
		return nil, err
	}
	// An HTTP server answering a TLS ClientHello with 400 still yields a
	// response, so only a completed TLS handshake proves HTTPS.
	if scheme == "https" && res.TLS == nil {
		res.Body.Close()
		return nil, io.EOF
	}
	return res, nil
}

// probePortScheme asks a loopback port whether it speaks HTTPS or HTTP.
func probePortScheme(port int) string {
	if port <= 0 || port > 65535 {
		return ""
	}
	if res, err := probeLoopback(port, "https"); err == nil {
		res.Body.Close()
		return "https"
	}
	if res, err := probeLoopback(port, "http"); err == nil {
		res.Body.Close()
		return "http"
	}
	return ""
}

// ProbePortServesProject fetches the root URL on a loopback port and reports
// whether its response carries one of the project's own names. Off-loopback
// redirects and slow or unreadable sockets are treated as "not this project".
func ProbePortServesProject(dir string, port int) bool {
	if port <= 0 || port > 65535 {
		return false
	}
	names := projectIdentityNames(dir)
	if len(names) == 0 {
		return false
	}
	scheme := probePortScheme(port)
	if scheme == "" {
		return false
	}
	res, err := probeLoopback(port, scheme)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, portProbeMaxBody))
	if err != nil {
		return false
	}
	low := strings.ToLower(string(body))
	for _, name := range names {
		if strings.Contains(low, strings.ToLower(name)) {
			return true
		}
	}
	return false
}
