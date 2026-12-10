// roles.go — the model refs a role assignment can name.
package config

// roleModelRef is one field a role points a model at, under the name the
// person sees it by.
type roleModelRef struct {
	Role string
	Ref  *string
}

// roleModelRefTargets lists every field a role points a model at. The fallback
// repair, the referenced-provider scan and the retired-model rename all walk
// this set, and they have to walk the same one: a role missing from any of them
// keeps a ref alive that no provider can resolve.
func (c *Config) roleModelRefTargets() []*string {
	named := c.namedRoleModelRefs()
	out := make([]*string, len(named))
	for i, r := range named {
		out[i] = r.Ref
	}
	return out
}

// roleField is one role and the field it points a model at.
type roleField struct {
	Role  string
	Field func(*Config) *string
}

// roleFields lists every role, in the order the window draws them. A role
// missing from this list is a role nothing reads: the config does not name
// it, the kernel does not look for it, and the window is told about it from
// here - so there is one list, not one per reader.
var roleFields = []roleField{
	{"planner", func(c *Config) *string { return &c.Agent.PlannerModel }},
	{"subagent", func(c *Config) *string { return &c.Agent.SubagentModel }},
	{"vision", func(c *Config) *string { return &c.Agent.VisionModel }},
	{"guardian", func(c *Config) *string { return &c.Agent.GuardianModel }},
	{"recovery", func(c *Config) *string { return &c.Agent.RecoveryModel }},
	{"triage", func(c *Config) *string { return &c.Agent.TriageModel }},
	{"decision", func(c *Config) *string { return &c.Agent.DecisionModel }},
	{"advisor", func(c *Config) *string { return &c.Agent.AdvisorModel }},
	{"title", func(c *Config) *string { return &c.Agent.TitleModel }},
}

func (c *Config) namedRoleModelRefs() []roleModelRef {
	if c == nil {
		return nil
	}
	out := make([]roleModelRef, 0, len(roleFields))
	for _, r := range roleFields {
		out = append(out, roleModelRef{r.Role, r.Field(c)})
	}
	return out
}

// RoleRef is one role and the field it points a model at.
type RoleRef struct {
	Role string
	Ref  *string
}

// RoleRefs lists every role and the field it points at, in the order the
// window draws them. The window is told about the roles from here, so a role
// the kernel reads but the window does not show cannot exist.
func (c *Config) RoleRefs() []RoleRef {
	if c == nil {
		return nil
	}
	named := c.namedRoleModelRefs()
	out := make([]RoleRef, 0, len(named))
	for _, r := range named {
		out = append(out, RoleRef{Role: r.Role, Ref: r.Ref})
	}
	return out
}

// RoleRefFor names the field a role points a model at, on the config given.
// The field belongs to that config, so a caller editing a copy writes to the
// copy and not to the one it read.
func RoleRefFor(c *Config, role string) (*string, bool) {
	if c == nil {
		return nil, false
	}
	for _, r := range roleFields {
		if r.Role == role {
			return r.Field(c), true
		}
	}
	return nil, false
}

func (c *Config) roleModelRefs() []string {
	targets := c.roleModelRefTargets()
	out := make([]string, 0, len(targets))
	for _, ref := range targets {
		out = append(out, *ref)
	}
	return out
}

// clearUnmovableRoleRefs empties the roles naming provider that cannot be handed
// to an arbitrary chat model: vision needs image input, decision a decision
// wire, advisor a different model than the main one. It returns the roles it
// emptied.
func (c *Config) clearUnmovableRoleRefs(provider string) []string {
	var cleared []string
	for _, r := range c.namedRoleModelRefs() {
		if r.Role == "planner" || r.Role == "subagent" {
			continue
		}
		if c.modelRefTargetsProvider(*r.Ref, provider) {
			*r.Ref = ""
			cleared = append(cleared, r.Role)
		}
	}
	return cleared
}
