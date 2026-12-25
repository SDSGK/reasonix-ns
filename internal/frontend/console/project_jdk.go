// Package console's project_jdk.go picks the JDK a Maven project actually
// asks for instead of blindly applying settings.defaultJdk (historically
// "jdk8"). A Spring Boot 3.x project declares java.version 17 and fails with
// UnsupportedClassVersionError when built or launched with Java 8, even though
// a suitable JDK is installed on the machine.
package console

import (
	"os"
	"regexp"
	"strconv"
	"strings"
)

var (
	pomCommentRE    = regexp.MustCompile(`(?s)<!--.*?-->`)
	pomPropertyRE   = regexp.MustCompile(`(?s)<([A-Za-z0-9_.-]+)>\s*([^<]+?)\s*</[A-Za-z0-9_.-]+>`)
	pomSpringBootRE = regexp.MustCompile(`(?s)<parent>.*?<artifactId>\s*spring-boot-starter-parent\s*</artifactId>.*?<version>\s*([^<\s]+)\s*</version>.*?</parent>`)
	jdkKeyVersionRE = regexp.MustCompile(`(?i)(?:jdk|java|openjdk|temurin|corretto|adoptopenjdk|zulu)[-_ ]?(\d+)`)
)

// pomJavaVersion reads the project's pom.xml and returns the Java major
// version it requires, or 0 when nothing is declared. It checks the usual
// Maven properties first (including ${...} references into <properties>) and
// falls back to the Spring Boot parent version: 3.x needs 17, 2.x needs 8.
func pomJavaVersion(p Project) int {
	path := buildPomPath(p)
	if path == "" {
		return 0
	}
	body, err := os.ReadFile(path)
	if err != nil || len(body) == 0 {
		return 0
	}
	text := pomCommentRE.ReplaceAllString(string(body), "")
	props := map[string]string{}
	for _, m := range pomPropertyRE.FindAllStringSubmatch(text, -1) {
		if _, exists := props[m[1]]; !exists {
			props[m[1]] = strings.TrimSpace(m[2])
		}
	}
	for _, key := range []string{"java.version", "maven.compiler.release", "maven.compiler.source", "maven.compiler.target"} {
		if major := javaMajorVersion(pomResolveProperty(props, key, 0)); major > 0 {
			return major
		}
	}
	if m := pomSpringBootRE.FindStringSubmatch(text); len(m) == 2 {
		switch major := javaMajorVersion(m[1]); {
		case major >= 3:
			return 17
		case major == 2:
			return 8
		}
	}
	return 0
}

func pomResolveProperty(props map[string]string, key string, depth int) string {
	raw := strings.TrimSpace(props[key])
	if depth >= 3 || !strings.HasPrefix(raw, "${") || !strings.HasSuffix(raw, "}") {
		return raw
	}
	return pomResolveProperty(props, strings.TrimSpace(raw[2:len(raw)-1]), depth+1)
}

// javaMajorVersion turns "1.8", "17", "21.0.2" or "3.2.5" into 8, 17, 21, 3.
func javaMajorVersion(s string) int {
	s = strings.Trim(strings.TrimSpace(s), `"'`)
	if s == "" || strings.Contains(s, "${") {
		return 0
	}
	if strings.HasPrefix(s, "1.") {
		if n, err := strconv.Atoi(strings.SplitN(s, ".", 3)[1]); err == nil {
			return n
		}
		return 0
	}
	if n, err := strconv.Atoi(strings.SplitN(s, ".", 2)[0]); err == nil && n > 0 {
		return n
	}
	return 0
}

// jdkKeyVersion extracts the Java major version from a configured JDK name
// such as "jdk8", "jdk17", "corretto-21" or plain "17". Unknown names return 0
// and are never chosen automatically.
func jdkKeyVersion(key string) int {
	key = strings.TrimSpace(key)
	if key == "" {
		return 0
	}
	if m := jdkKeyVersionRE.FindStringSubmatch(key); len(m) == 2 {
		if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
			return n
		}
	}
	return javaMajorVersion(key)
}

// chooseJDKForVersion picks the lowest configured JDK meeting the requested
// major version. Ties are broken by key name for stable behavior.
func chooseJDKForVersion(need int, maps ...map[string]string) (string, string) {
	type candidate struct {
		key, home string
		version   int
	}
	var best candidate
	for _, m := range maps {
		for key, home := range m {
			home = strings.TrimSpace(home)
			if home == "" {
				continue
			}
			ver := jdkKeyVersion(key)
			if ver < need {
				continue
			}
			if best.home == "" || ver < best.version || (ver == best.version && key < best.key) {
				best = candidate{key: key, home: home, version: ver}
			}
		}
	}
	return best.key, best.home
}

// scanResolveJDK resolves the JDK key and home for a project in one place:
// an explicit per-project choice wins; otherwise a Maven requirement from
// pom.xml selects a matching installed JDK; otherwise the saved default wins.
func scanResolveJDK(p Project, explicit string, settings, defaults Settings) (string, string) {
	// Only the pom-driven path consults platform-detected JDKs: an explicit
	// project choice or the saved default must keep the exact home the config
	// resolved to before, even when the machine has another JDK installed.
	base := []map[string]string{settings.JDKs, defaults.JDKs}
	lookup := func(key string) string {
		if key == "" {
			return ""
		}
		for _, m := range base {
			if home := strings.TrimSpace(m[key]); home != "" {
				return home
			}
		}
		return ""
	}
	if explicit != "" {
		return explicit, lookup(explicit)
	}
	if need := pomJavaVersion(p); need > 0 {
		maps := []map[string]string{settings.JDKs, CachedPlatformJDKs(), defaults.JDKs}
		if key, home := chooseJDKForVersion(need, maps...); home != "" {
			return key, home
		}
	}
	key := settings.DefaultJDK
	if key == "" {
		key = defaults.DefaultJDK
	}
	return key, lookup(key)
}
