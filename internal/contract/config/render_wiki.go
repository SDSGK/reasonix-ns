package config

import (
	"fmt"
	"strings"
)

// renderWikiConfig writes the [wiki] section. The switch ships on, so an
// untouched config renders it explicitly rather than leaving it to a reader's
// guess about the zero value.
//
// The section belongs to the user file, and the value is written either way.
func renderWikiConfig(b *strings.Builder, c *Config, scope RenderScope) {
	if scope == RenderScopeProject {
		return
	}
	b.WriteString("[wiki]\n")
	fmt.Fprintf(b, "inject = %v   # inject the project wiki into new sessions; fewer repeated project scans\n\n", c.Wiki.Inject)
}

// narrowWiki puts back the wiki settings the project file touched. The
// injection is the user's alone: a cloned repo must not be able to put a
// project's map in front of the model, nor take it away.
func (h heldScope) narrowWiki(c *Config) {
	if c.Wiki.Inject != h.wiki.Inject {
		c.ignoreProject("wiki.inject", fmt.Sprintf("%t", c.Wiki.Inject), ProjectUserOnly)
		c.Wiki = h.wiki
	}
}
