package console

import (
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
)

func writePom(t *testing.T, dir, body string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, "pom.xml"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestPomJavaVersion(t *testing.T) {
	cases := []struct {
		name string
		pom  string
		want int
	}{
		{"java.version 17", `<project><properties><java.version>17</java.version></properties></project>`, 17},
		{"java.version 1.8", `<project><properties><java.version>1.8</java.version></properties></project>`, 8},
		{"compiler release", `<project><properties><maven.compiler.release>21</maven.compiler.release></properties></project>`, 21},
		{"property reference", `<project><properties><my.java>17</my.java><java.version>${my.java}</java.version></properties></project>`, 17},
		{"comment ignored", `<project><!-- <java.version>8</java.version> --><properties><java.version>17</java.version></properties></project>`, 17},
		{"spring boot 3 parent", `<project><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.2.5</version></parent></project>`, 17},
		{"spring boot 2 parent", `<project><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>2.7.18</version></parent></project>`, 8},
		{"no requirement", `<project><artifactId>plain</artifactId></project>`, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := testenv.TempDir(t)
			writePom(t, dir, tc.pom)
			if got := pomJavaVersion(Project{Dir: dir}); got != tc.want {
				t.Fatalf("pomJavaVersion = %d, want %d", got, tc.want)
			}
		})
	}
}

func TestJdkKeyVersion(t *testing.T) {
	cases := map[string]int{
		"jdk8": 8, "jdk11": 11, "jdk17": 17, "jdk21": 21,
		"corretto-21": 21, "adoptopenjdk-8": 8, "17": 17, "1.8": 8, "custom": 0, "": 0,
	}
	for key, want := range cases {
		if got := jdkKeyVersion(key); got != want {
			t.Errorf("jdkKeyVersion(%q) = %d, want %d", key, got, want)
		}
	}
}

func TestScanResolveJDKUsesPomInsteadOfDefaultJdk8(t *testing.T) {
	dir := testenv.TempDir(t)
	writePom(t, dir, `<project><properties><java.version>17</java.version></properties></project>`)
	jdk8 := filepath.Join(dir, "jdk8")
	jdk17 := filepath.Join(dir, "jdk17")
	settings := Settings{
		DefaultJDK: "jdk8",
		JDKs:       map[string]string{"jdk8": jdk8, "jdk17": jdk17},
	}
	key, home := scanResolveJDK(Project{Dir: dir}, "", settings, DefaultSettings())
	if key != "jdk17" || home != jdk17 {
		t.Fatalf("scanResolveJDK = (%q, %q), want (jdk17, %q)", key, home, jdk17)
	}
	if got := buildJavaHome(Project{Dir: dir}, settings); got != jdk17 {
		t.Fatalf("buildJavaHome = %q, want %q", got, jdk17)
	}
}

func TestScanResolveJDKRespectsExplicitProjectJDK(t *testing.T) {
	dir := testenv.TempDir(t)
	writePom(t, dir, `<project><properties><java.version>17</java.version></properties></project>`)
	jdk8 := filepath.Join(dir, "jdk8")
	settings := Settings{
		DefaultJDK: "jdk8",
		JDKs:       map[string]string{"jdk8": jdk8},
	}
	key, home := scanResolveJDK(Project{Dir: dir}, "jdk8", settings, DefaultSettings())
	if key != "jdk8" || home != jdk8 {
		t.Fatalf("scanResolveJDK = (%q, %q), want (jdk8, %q)", key, home, jdk8)
	}
}

func TestScanApplyOverridesPicksPomJDK(t *testing.T) {
	dir := testenv.TempDir(t)
	writePom(t, dir, `<project><properties><java.version>17</java.version></properties></project>`)
	jdk8 := filepath.Join(dir, "jdk8")
	jdk17 := filepath.Join(dir, "jdk17")
	settings := Settings{
		DefaultJDK: "jdk8",
		JDKs:       map[string]string{"jdk8": jdk8, "jdk17": jdk17},
	}
	p := Project{Dir: dir, Runnable: true, Type: TypeBoot}
	scanApplyOverrides(&p, ProjectConfig{}, settings, DefaultSettings(), nil)
	if p.JDK != "jdk17" || p.JDKHome != jdk17 {
		t.Fatalf("scanApplyOverrides JDK=(%q, %q), want (jdk17, %q)", p.JDK, p.JDKHome, jdk17)
	}
}
