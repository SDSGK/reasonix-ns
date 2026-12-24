package serve

import (
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/config"
)

func TestProjectExtraRootsReadsGrantedFolders(t *testing.T) {
	t.Setenv("REASONIX_HOME", testenv.TempDir(t))
	primary, extra, other := testenv.TempDir(t), testenv.TempDir(t), testenv.TempDir(t)
	store := config.NewProjectGrantStore(config.Roots{}.Home())
	if err := store.Update(primary, func(g config.ProjectGrant) (config.ProjectGrant, error) {
		g.AllowWrite = []string{extra, primary}
		return g, nil
	}); err != nil {
		t.Fatal(err)
	}
	got := projectExtraRoots([]string{primary, other})
	if !slices.Equal(got, []string{extra}) {
		t.Fatalf("extra roots = %v, want [%s]", got, extra)
	}
	if got := projectExtraRoots([]string{filepath.Clean(primary) + string(filepath.Separator)}); !slices.Equal(got, []string{extra}) {
		t.Fatalf("extra roots with trailing separator = %v, want [%s]", got, extra)
	}
	rememberWorkspace(primary)
	srv := httptest.NewServer(operatorHandler(NewHub(HubOptions{})))
	defer srv.Close()
	rows := hubGet[[]treeWorkspace](t, srv, "/tree")
	if len(rows) != 1 || !slices.Equal(rows[0].ExtraRoots, []string{extra}) {
		t.Fatalf("/tree extra roots = %+v, want [[%s]]", rows, extra)
	}
}

// Reconciling grants must work for a project with no open pane, and the tree
// must pick up the result immediately.
func TestEditProjectExtraRootsWithoutOpenPane(t *testing.T) {
	t.Setenv("REASONIX_HOME", testenv.TempDir(t))
	primary, extra := testenv.TempDir(t), testenv.TempDir(t)
	rememberWorkspace(primary)
	vet := func(_, dir string, _ []string) (string, error) { return filepath.Clean(dir), nil }
	if err := reconcileProjectExtraRoots(primary, []string{extra}, nil, vet); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(operatorHandler(NewHub(HubOptions{})))
	defer srv.Close()
	rows := hubGet[[]treeWorkspace](t, srv, "/tree")
	if len(rows) != 1 || !slices.Equal(rows[0].ExtraRoots, []string{extra}) {
		t.Fatalf("/tree after add = %+v, want extra [%s]", rows, extra)
	}

	resp := postJSON(t, srv.URL+"/tree/workspaces/extra-roots", map[string]any{
		"root": primary, "add": []string{}, "remove": []string{extra},
	})
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("remove status = %d: %s", resp.StatusCode, body)
	}
	rows = hubGet[[]treeWorkspace](t, srv, "/tree")
	if len(rows) != 1 || len(rows[0].ExtraRoots) != 0 {
		t.Fatalf("/tree after remove = %+v, want no extras", rows)
	}
}
