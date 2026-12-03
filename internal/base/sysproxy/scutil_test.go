//go:build darwin

package sysproxy

import (
	"slices"
	"testing"
)

func TestParseScutilSettings(t *testing.T) {
	out := `<dictionary> {
  ExceptionsList : <array> {
    0 : 127.0.0.1
    1 : *.corp.local
  }
  HTTPEnable : 1
  HTTPPort : 7897
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 0
  HTTPSPort : 7898
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7899
  SOCKSProxy : 127.0.0.1
}`
	s := parseScutilSettings(out)
	if s.http == nil || s.http.String() != "http://127.0.0.1:7897" {
		t.Fatalf("http = %v", s.http)
	}
	if s.https != nil {
		t.Fatalf("https = %v, want none: the machine has it off", s.https)
	}
	if s.socks == nil || s.socks.String() != "socks5://127.0.0.1:7899" {
		t.Fatalf("socks = %v", s.socks)
	}
	if !slices.Equal(s.bypass, []string{"127.0.0.1", "*.corp.local"}) {
		t.Fatalf("bypass = %v", s.bypass)
	}
}

func TestParseScutilSettingsWithoutProxies(t *testing.T) {
	s := parseScutilSettings("<dictionary> {\n  HTTPEnable : 0\n}")
	if s.http != nil || s.https != nil || s.socks != nil {
		t.Fatalf("settings = %+v, want no proxy", s)
	}
}
