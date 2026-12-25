package serve

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/config"
)

// swapFixture makes project folders outside the system temp dir, which the
// writable-root vetting deliberately refuses.
func swapFixture(t *testing.T) (primary, extraA, extraB, stranger string) {
	t.Helper()
	base, err := os.MkdirTemp(".", "swap-primary-*")
	if err != nil {
		t.Fatal(err)
	}
	base, err = filepath.Abs(base)
	if err != nil {
		t.Fatal(err)
	}
	base, err = filepath.EvalSymlinks(base)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(base) })
	mk := func(name string) string {
		dir := filepath.Join(base, name)
		if err := os.Mkdir(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		return dir
	}
	return mk("primary"), mk("extra-a"), mk("extra-b"), mk("stranger")
}

func swapServer(t *testing.T) *httptest.Server {
	t.Helper()
	t.Setenv("REASONIX_HOME", testenv.TempDir(t))
	t.Setenv("HOME", testenv.TempDir(t))
	t.Setenv("USERPROFILE", os.Getenv("HOME"))
	srv := httptest.NewServer(operatorHandler(NewHub(HubOptions{})))
	t.Cleanup(srv.Close)
	return srv
}

func swapStatus(t *testing.T, resp *http.Response, want int) {
	t.Helper()
	if resp.StatusCode != want {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("status = %d, want %d: %s", resp.StatusCode, want, body)
	}
}

func TestSwapPrimaryRootKeepsEveryGrant(t *testing.T) {
	srv := swapServer(t)
	primary, extraA, extraB, _ := swapFixture(t)
	store := config.NewProjectGrantStore(config.Roots{}.Home())
	if err := store.Update(primary, func(g config.ProjectGrant) (config.ProjectGrant, error) {
		g.Allow = []string{"Bash(go test:*)"}
		g.Trust = config.WorkspaceTrusted
		g.AllowWrite = []string{extraA, extraB}
		return g, nil
	}); err != nil {
		t.Fatal(err)
	}
	rememberWorkspace(primary)

	resp := postJSON(t, srv.URL+"/tree/workspaces/swap-primary", map[string]any{
		"root": primary, "target": extraB,
	})
	swapStatus(t, resp, http.StatusOK)
	var view struct {
		Root       string   `json:"root"`
		ExtraRoots []string `json:"extraRoots"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&view); err != nil {
		t.Fatal(err)
	}
	if view.Root != extraB {
		t.Fatalf("root = %q, want %q", view.Root, extraB)
	}
	if !slices.Equal(view.ExtraRoots, []string{primary, extraA}) {
		t.Fatalf("extraRoots = %v, want [%s %s]", view.ExtraRoots, primary, extraA)
	}

	rows := hubGet[[]treeWorkspace](t, srv, "/tree")
	if len(rows) != 1 || rows[0].Root != extraB || !slices.Equal(rows[0].ExtraRoots, []string{primary, extraA}) {
		t.Fatalf("/tree after swap = %+v, want root %s with extras [%s %s]", rows, extraB, primary, extraA)
	}
	newGrant, err := store.Grant(extraB)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(newGrant.Allow, "Bash(go test:*)") || newGrant.Trust != config.WorkspaceTrusted {
		t.Fatalf("new primary lost its approvals: %+v", newGrant)
	}
	if len(newGrant.AllowWrite) != 2 || !slices.Contains(newGrant.AllowWrite, primary) || !slices.Contains(newGrant.AllowWrite, extraA) {
		t.Fatalf("new primary grants = %v, want [%s %s]", newGrant.AllowWrite, primary, extraA)
	}
	oldGrant, err := store.Grant(primary)
	if err != nil {
		t.Fatal(err)
	}
	if len(oldGrant.AllowWrite) != 0 {
		t.Fatalf("demoted primary kept stale extras: %v", oldGrant.AllowWrite)
	}
	// Every extra root the sidebar now shows must still pass readable vetting,
	// which is what keeps the sidebar file tree from returning 404.
	cfg, err := config.LoadForRootReadOnly(extraB)
	if err != nil {
		t.Fatal(err)
	}
	for _, dir := range rows[0].ExtraRoots {
		if _, err := cfg.VetReadableRoot(extraB, dir); err != nil {
			t.Fatalf("VetReadableRoot(%q) = %v, want readable", dir, err)
		}
	}
}

func TestSwapPrimaryRootRefusesUngrantedAndProtectedFolders(t *testing.T) {
	srv := swapServer(t)
	primary, extraA, _, stranger := swapFixture(t)
	store := config.NewProjectGrantStore(config.Roots{}.Home())
	if err := store.Update(primary, func(g config.ProjectGrant) (config.ProjectGrant, error) {
		g.AllowWrite = []string{extraA}
		return g, nil
	}); err != nil {
		t.Fatal(err)
	}
	rememberWorkspace(primary)

	for _, tc := range []struct {
		name, target, code string
	}{
		{"ungranted", stranger, "workspace.root_not_granted"},
		{"the primary itself", primary, string(config.RootCoveredAlready)},
		{"relative", "../elsewhere", "workspace_roots.path_required"},
		{"missing", filepath.Join(primary, "no-such-folder"), "workspace_roots.not_directory"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resp := postJSON(t, srv.URL+"/tree/workspaces/swap-primary", map[string]any{
				"root": primary, "target": tc.target,
			})
			swapStatus(t, resp, http.StatusBadRequest)
			var body struct {
				Error string `json:"error"`
				Code  string `json:"code"`
			}
			if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
				t.Fatal(err)
			}
			if body.Code != tc.code {
				t.Fatalf("code = %q, want %q (%s)", body.Code, tc.code, body.Error)
			}
		})
	}
	rows := hubGet[[]treeWorkspace](t, srv, "/tree")
	if len(rows) != 1 || rows[0].Root != primary || !slices.Equal(rows[0].ExtraRoots, []string{extraA}) {
		t.Fatalf("a refused swap changed the tree: %+v", rows)
	}
}

func TestSwapPrimaryRootVetsBothPathsBeforeWriting(t *testing.T) {
	srv := swapServer(t)
	primary, extraA, _, _ := swapFixture(t)
	store := config.NewProjectGrantStore(config.Roots{}.Home())
	if err := store.Update(primary, func(g config.ProjectGrant) (config.ProjectGrant, error) {
		g.AllowWrite = []string{extraA}
		return g, nil
	}); err != nil {
		t.Fatal(err)
	}
	rememberWorkspace(primary)
	// The demoted primary lies inside the system temp dir, which VetExtraRoot
	// refuses as an overlapping write root.
	tempPrimary := testenv.TempDir(t)
	tempExtra := testenv.TempDir(t)
	if err := store.Update(tempPrimary, func(g config.ProjectGrant) (config.ProjectGrant, error) {
		g.AllowWrite = []string{tempExtra}
		return g, nil
	}); err != nil {
		t.Fatal(err)
	}
	rememberWorkspace(tempPrimary)

	resp := postJSON(t, srv.URL+"/tree/workspaces/swap-primary", map[string]any{
		"root": tempPrimary, "target": tempExtra,
	})
	swapStatus(t, resp, http.StatusBadRequest)
	var body struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if body.Code != string(config.RootOverlapsWrite) {
		t.Fatalf("code = %q, want %q", body.Code, config.RootOverlapsWrite)
	}
	rows := hubGet[[]treeWorkspace](t, srv, "/tree")
	if len(rows) != 2 {
		t.Fatalf("a refused swap changed the remembered projects: %+v", rows)
	}
	for _, row := range rows {
		if row.Root == tempExtra {
			t.Fatalf("the refused target became a primary: %+v", row)
		}
	}
}
