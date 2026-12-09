package serve

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/config"
	"reasonix/internal/contract/tool"
	"reasonix/internal/session/control"
)

// The settings page lists the tools a session carries plus the names the user
// removed. Every name it shows is a name the backend knows: the frontend has
// one line of wording per name, so a name nothing registers would reach the
// user as a row with nothing to say.
func TestToolSettingsListOnlyNamesTheBackendKnows(t *testing.T) {
	home := testenv.TempDir(t)
	t.Setenv("REASONIX_HOME", home)
	// The user file names a tool this build never registered, and one it does.
	if err := os.WriteFile(filepath.Join(home, "config.toml"),
		[]byte("[tools]\ndisabled = [\"not_a_tool\", \"web_fetch\"]\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	reg := tool.NewRegistry()
	reg.Add(listedTool{"web_fetch"})
	bc := NewBroadcaster()
	ctrl := control.New(control.Options{Sink: bc, Registry: reg, SessionDir: testenv.TempDir(t)})
	t.Cleanup(ctrl.Close)
	closeSharedCatalogsOnCleanup(t)
	s := New(ctrl, bc, config.ServeConfig{})
	s.AllowProviderEdit()
	srv := httptest.NewServer(operatorHandler(s))
	defer srv.Close()

	got := readJSON[control.ToolSettings](t, srv.URL, "/tools")
	var names []string
	for _, item := range got.Tools {
		names = append(names, item.Name)
	}
	if slices.Contains(names, "not_a_tool") {
		t.Fatalf("/tools lists %v, want no name the backend does not know", names)
	}
	if !slices.Contains(names, "web_fetch") {
		t.Fatalf("/tools = %v, want the removed web_fetch to stay visible", names)
	}
}
