package console

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
)

// A Tomcat launch must honour the project's configured port and deploy its
// build output. The stock server.xml hard-codes 8080, which fails to bind when
// another JVM owns it while the launch still reports success.
func TestPrepareTomcatBaseRewritesPortAndDeploysWebapp(t *testing.T) {
	home := testenv.TempDir(t)
	conf := filepath.Join(home, "conf")
	if err := os.MkdirAll(conf, 0o755); err != nil {
		t.Fatal(err)
	}
	xml := `<Server><Connector port="8080" protocol="HTTP/1.1"/><Connector port="8443" protocol="org.apache.coyote.http11.Http11NioProtocol"/></Server>`
	if err := os.WriteFile(filepath.Join(conf, "server.xml"), []byte(xml), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(home, "bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	project := testenv.TempDir(t)
	webapp := filepath.Join(project, "target", "app-1.0")
	if err := os.MkdirAll(filepath.Join(webapp, "WEB-INF"), 0o755); err != nil {
		t.Fatal(err)
	}
	rt := testenv.TempDir(t)
	if err := prepareTomcatBase(home, rt, 9998, project, ""); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(filepath.Join(rt, "tomcat-base", "conf", "server.xml"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(got), `port="9998"`) || !strings.Contains(string(got), `port="8443"`) {
		t.Fatalf("server.xml ports wrong: %s", got)
	}
	link, err := os.Readlink(filepath.Join(rt, "tomcat-base", "webapps", "ROOT"))
	if err != nil || link != webapp {
		t.Fatalf("ROOT deploy = %q, err %v, want %q", link, err, webapp)
	}
}
