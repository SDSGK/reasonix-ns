package config

import "testing"

// The roles are read by the kernel, by the config's own repair and by the
// window. A role that appears in one of those and not in another keeps a
// model assigned that nothing can show or change.
func TestEveryRoleHasItsOwnName(t *testing.T) {
	seen := map[string]bool{}
	for _, r := range roleFields {
		if r.Role == "" {
			t.Fatal("a role with no name")
		}
		if seen[r.Role] {
			t.Fatalf("role %q is listed twice", r.Role)
		}
		seen[r.Role] = true
	}
}

// The window is told about the roles from here, so what it is told has to be
// what the config reads.
func TestRoleRefsNameEveryRoleTheConfigReads(t *testing.T) {
	cfg := &Config{}
	refs := cfg.RoleRefs()
	if len(refs) != len(roleFields) {
		t.Fatalf("RoleRefs named %d roles, want %d", len(refs), len(roleFields))
	}
	for i, r := range refs {
		if r.Role != roleFields[i].Role {
			t.Fatalf("role %d is %q, want %q", i, r.Role, roleFields[i].Role)
		}
		if r.Ref == nil {
			t.Fatalf("role %q points at nothing", r.Role)
		}
	}
}

// A role the config names has to be one the window can ask about by name.
func TestRoleRefForFindsEveryRoleAndNothingElse(t *testing.T) {
	cfg := &Config{}
	for _, r := range roleFields {
		ref, ok := RoleRefFor(cfg, r.Role)
		if !ok || ref == nil {
			t.Fatalf("role %q was not found", r.Role)
		}
		if ref != r.Field(cfg) {
			t.Fatalf("role %q points somewhere else", r.Role)
		}
	}
	if _, ok := RoleRefFor(cfg, "no-such-role"); ok {
		t.Fatal("a role that does not exist was found")
	}
}
