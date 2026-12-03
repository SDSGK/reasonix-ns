//go:build darwin || linux

package sysproxy

import (
	"net/url"
	"slices"
	"testing"
)

func TestSettingsForURL(t *testing.T) {
	http := &url.URL{Scheme: "http", Host: "127.0.0.1:7890"}
	https := &url.URL{Scheme: "http", Host: "127.0.0.1:7891"}
	socks := &url.URL{Scheme: "socks5", Host: "127.0.0.1:7892"}
	for _, tc := range []struct {
		name     string
		settings settings
		target   string
		want     string
	}{
		{"http takes the http proxy", settings{http: http}, "http://example.com/a", "http://127.0.0.1:7890"},
		{"https takes the https proxy", settings{https: https}, "https://example.com/a", "http://127.0.0.1:7891"},
		{"https falls back to the http proxy", settings{http: http}, "https://example.com/a", "http://127.0.0.1:7890"},
		{"https falls back to the socks proxy", settings{socks: socks}, "https://example.com/a", "socks5://127.0.0.1:7892"},
		{"no proxy means a direct connection", settings{}, "https://example.com/a", ""},
		{"an exception means a direct connection", settings{http: http, bypass: []string{"*.corp.local"}}, "https://a.corp.local/x", ""},
		{"an exception does not cover a sibling", settings{http: http, bypass: []string{"*.corp.local"}}, "https://example.com/x", "http://127.0.0.1:7890"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			target, err := url.Parse(tc.target)
			if err != nil {
				t.Fatal(err)
			}
			got := tc.settings.forURL(target)
			if tc.want == "" {
				if got != nil {
					t.Fatalf("forURL = %v, want a direct connection", got)
				}
				return
			}
			if got == nil || got.String() != tc.want {
				t.Fatalf("forURL = %v, want %s", got, tc.want)
			}
		})
	}
}

func TestSettingsHosts(t *testing.T) {
	s := settings{
		http:  &url.URL{Scheme: "http", Host: "127.0.0.1:7890"},
		https: &url.URL{Scheme: "http", Host: "127.0.0.1:7891"},
		socks: &url.URL{Scheme: "socks5", Host: "127.0.0.1:7892"},
	}
	if got := s.hosts(); !slices.Equal(got, []string{"127.0.0.1:7890", "127.0.0.1:7891", "127.0.0.1:7892"}) {
		t.Fatalf("hosts = %v", got)
	}
	if got := (settings{}).hosts(); len(got) != 0 {
		t.Fatalf("hosts of no proxy = %v", got)
	}
}

func TestExceptionsBypassed(t *testing.T) {
	for _, tc := range []struct {
		host       string
		exceptions []string
		want       bool
	}{
		{"a.corp.local", []string{"*.corp.local"}, true},
		{"corp.local", []string{"*.corp.local"}, true},
		{"a.corp.example", []string{"*.corp.local"}, false},
		{"example.com", []string{"example.com"}, true},
		{"EXAMPLE.com", []string{"example.com"}, true},
		{"10.0.0.5", []string{"10.0.0.0/8"}, true},
		{"11.0.0.5", []string{"10.0.0.0/8"}, false},
		{"example.com", nil, false},
	} {
		if got := exceptionsBypassed(tc.host, tc.exceptions); got != tc.want {
			t.Errorf("exceptionsBypassed(%q, %v) = %v, want %v", tc.host, tc.exceptions, got, tc.want)
		}
	}
}
