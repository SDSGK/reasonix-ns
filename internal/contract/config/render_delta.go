package config

import (
	"fmt"
	"reflect"
	"strings"
)

// renderDeltaHeader writes the model, language and schema keys a project file
// states differently from the built-in defaults.
func renderDeltaHeader(b *strings.Builder, c *Config, d *Config) {
	if v := configVersion(c); v != d.ConfigVersion {
		fmt.Fprintf(b, "config_version = %d\n", v)
	}
	if c.DefaultModel != d.DefaultModel {
		fmt.Fprintf(b, "default_model = %q\n", c.DefaultModel)
	}
	if c.Language != "" && c.Language != d.Language {
		fmt.Fprintf(b, "language = %q\n", c.Language)
	}
}

// renderDeltaUI writes the [ui] section — whole-section comparison.
func renderDeltaUI(b *strings.Builder, c *Config, d *Config) {
	// [ui] section — whole-section comparison
	if !reflect.DeepEqual(c.UI, d.UI) {
		b.WriteString("[ui]\n")
		if c.UI.Theme != d.UI.Theme {
			fmt.Fprintf(b, "theme = %q\n", c.UITheme())
		}
		if s := c.UIThemeStyle(); s != "" && s != d.UIThemeStyle() {
			fmt.Fprintf(b, "theme_style = %q\n", s)
		}
		if l := c.UIShortcutLayout(); l != "classic" {
			fmt.Fprintf(b, "shortcut_layout = %q\n", l)
		}
		if strings.TrimSpace(c.UI.CursorShape) != "" {
			fmt.Fprintf(b, "cursor_shape = %q\n", c.UICursorShape())
		}
		if c.UI.CloseBehavior != d.UI.CloseBehavior {
			fmt.Fprintf(b, "close_behavior = %q\n", c.DesktopCloseBehavior())
		}
		if c.UI.ShowReasoning != d.UI.ShowReasoning {
			fmt.Fprintf(b, "show_reasoning = %v\n", c.UI.ShowReasoning)
		}
		if c.UI.ShowTurnUsage != d.UI.ShowTurnUsage {
			fmt.Fprintf(b, "show_turn_usage = %v\n", c.UI.ShowTurnUsage)
		}
		if c.UI.ShowChangedFiles != d.UI.ShowChangedFiles {
			fmt.Fprintf(b, "show_changed_files = %v\n", c.UI.ShowChangedFiles)
		}
		if c.UI.FoldTurnWork != d.UI.FoldTurnWork {
			fmt.Fprintf(b, "fold_turn_work = %v\n", c.UI.FoldTurnWork)
		}
		if c.UI.ShowReceipt != d.UI.ShowReceipt {
			fmt.Fprintf(b, "show_receipt = %v\n", c.UI.ShowReceipt)
		}
		b.WriteString("\n")
	}
}

// renderDeltaNetwork writes the [network] section.
func renderDeltaNetwork(b *strings.Builder, c *Config, d *Config) {
	// [network] section
	if networkDeltaDiffers(c, d) {
		b.WriteString("[network]\n")
		if c.Network.ProxyMode != d.Network.ProxyMode {
			fmt.Fprintf(b, "proxy_mode = %q\n", c.NetworkProxyMode())
		}
		if c.Network.ProxyURL != "" {
			fmt.Fprintf(b, "proxy_url = %q\n", c.Network.ProxyURL)
		}
		if c.Network.NoProxy != "" {
			fmt.Fprintf(b, "no_proxy = %q\n", c.Network.NoProxy)
		}
		if c.Network.Proxy.Type != "" || c.Network.Proxy.Server != "" || c.Network.Proxy.Port > 0 || c.Network.Proxy.Username != "" || c.Network.Proxy.Password != "" {
			b.WriteString("[network.proxy]\n")
			pt := c.Network.Proxy.Type
			if pt == "" {
				pt = "socks5"
			}
			fmt.Fprintf(b, "type = %q\n", pt)
			if c.Network.Proxy.Server != "" {
				fmt.Fprintf(b, "server = %q\n", c.Network.Proxy.Server)
			}
			if c.Network.Proxy.Port > 0 {
				fmt.Fprintf(b, "port = %d\n", c.Network.Proxy.Port)
			}
			if c.Network.Proxy.Username != "" {
				fmt.Fprintf(b, "username = %q\n", c.Network.Proxy.Username)
			}
			if c.Network.Proxy.Password != "" {
				fmt.Fprintf(b, "password = %q\n", c.Network.Proxy.Password)
			}
		}
		b.WriteString("\n")
	}
}

// renderDeltaAgent writes the [agent] section — per-field comparison.
func renderDeltaAgent(b *strings.Builder, c *Config, d *Config) {
	// [agent] section — per-field comparison
	var agentBuf strings.Builder
	anyAgent := renderAgentDelta(&agentBuf, c, d)
	anyAgent = renderAgentTail(&agentBuf, c, d) || anyAgent

	if anyAgent {
		b.WriteString("[agent]\n")
		b.WriteString(agentBuf.String())
		b.WriteString("\n")
	}
}

// renderDeltaProviders writes the user-defined providers a project file keeps.
func renderDeltaProviders(b *strings.Builder, c *Config, d *Config) {
	// [[providers]] — include user-defined providers that aren't built-in
	proj := projectScopedConfigForRender(c)
	if proj != nil && len(proj.Providers) > 0 && projectProvidersDifferFromDefaults(proj.Providers, d) {
		for _, p := range proj.Providers {
			b.WriteString("[[providers]]\n")
			renderProviderEntryPlain(b, p)
			b.WriteString("\n")
		}
	}
}

// renderDeltaTools writes the [tools] section and the MCP load modes.
func renderDeltaTools(b *strings.Builder, c *Config, d *Config) {
	// [tools]
	if c.Tools.listsSet() ||
		(c.Tools.BashTimeoutSeconds != nil && *c.Tools.BashTimeoutSeconds != 0) ||
		(c.Tools.MCPStartupTimeoutSeconds != nil && *c.Tools.MCPStartupTimeoutSeconds > 0) ||
		(c.Tools.MCPCallTimeoutSeconds != nil && *c.Tools.MCPCallTimeoutSeconds > 0) ||
		c.Tools.ProtectChangedFiles != nil ||
		c.Tools.BrowserTools != nil || c.Tools.MCPResources || c.Tools.PresentFiles != d.Tools.PresentFiles || c.Tools.any() {
		b.WriteString("[tools]\n")
		renderToolLists(b, c, false)
		if c.Tools.BashTimeoutSeconds != nil && *c.Tools.BashTimeoutSeconds != 0 {
			fmt.Fprintf(b, "bash_timeout_seconds = %d\n", *c.Tools.BashTimeoutSeconds)
		}
		if c.Tools.MCPStartupTimeoutSeconds != nil && *c.Tools.MCPStartupTimeoutSeconds > 0 {
			fmt.Fprintf(b, "mcp_startup_timeout_seconds = %d\n", *c.Tools.MCPStartupTimeoutSeconds)
		}
		if c.Tools.MCPCallTimeoutSeconds != nil && *c.Tools.MCPCallTimeoutSeconds > 0 {
			fmt.Fprintf(b, "mcp_call_timeout_seconds = %d\n", *c.Tools.MCPCallTimeoutSeconds)
		}
		if c.Tools.ProtectChangedFiles != nil {
			fmt.Fprintf(b, "protect_changed_files = %v\n", *c.Tools.ProtectChangedFiles)
		}
		renderToolsSwitches(b, c.Tools)
		b.WriteString("\n")
	}
	renderMCPLoadSection(b, c.Tools.MCPLoad)
}

// renderDeltaBackgroundJobs writes the [tools.background_jobs] section.
func renderDeltaBackgroundJobs(b *strings.Builder, c *Config, d *Config) {
	// [tools.background_jobs]
	if c.Tools.BackgroundJobs != d.Tools.BackgroundJobs {
		if c.Tools.BackgroundJobs.StalledWarningSeconds != nil && *c.Tools.BackgroundJobs.StalledWarningSeconds > 0 {
			b.WriteString("[tools.background_jobs]\n")
			fmt.Fprintf(b, "stalled_warning_seconds = %d\n", *c.Tools.BackgroundJobs.StalledWarningSeconds)
			b.WriteString("\n")
		}
	}
}

// renderDeltaShell writes the [tools.shell] section.
func renderDeltaShell(b *strings.Builder, c *Config, d *Config) {
	// [tools.shell]
	// Env is user-global, so it is never part of a project delta; comparing the
	// whole struct would write an empty [tools.shell] header on every save.
	if c.Tools.Shell.Prefer != d.Tools.Shell.Prefer || c.Tools.Shell.Path != d.Tools.Shell.Path {
		b.WriteString("[tools.shell]\n")
		if c.Tools.Shell.Prefer != d.Tools.Shell.Prefer {
			fmt.Fprintf(b, "prefer = %q\n", c.Tools.Shell.Prefer)
		}
		if c.Tools.Shell.Path != d.Tools.Shell.Path {
			fmt.Fprintf(b, "path = %q\n", c.Tools.Shell.Path)
		}
		b.WriteString("\n")
	}
}

// renderDeltaTooling writes the [lsp] section, the browser settings and the
// project skill paths.
func renderDeltaTooling(b *strings.Builder, c *Config, d *Config) {
	// [lsp]
	if !reflect.DeepEqual(c.LSP, d.LSP) {
		renderLSPConfig(b, c.LSP)
	}
	renderChangedBrowserConfig(b, c.Browser, d.Browser)

	renderProjectSkillsConfig(b, c, d)
}

// renderDeltaPermissions writes the [permissions] section.
func renderDeltaPermissions(b *strings.Builder, c *Config, d *Config) {
	// [permissions]
	if !reflect.DeepEqual(c.Permissions, d.Permissions) {
		b.WriteString("[permissions]\n")
		mode := c.Permissions.Mode
		if mode == "" {
			mode = "ask"
		}
		if mode != "ask" {
			fmt.Fprintf(b, "mode = %q\n", mode)
		}
		renderPermissionFlags(b, c, false)
		if len(c.Permissions.Deny) > 0 {
			fmt.Fprintf(b, "deny = %s\n", renderStringArray(c.Permissions.Deny))
		}
		if len(c.Permissions.Allow) > 0 {
			fmt.Fprintf(b, "allow = %s\n", renderStringArray(c.Permissions.Allow))
		}
		if len(c.Permissions.Ask) > 0 {
			fmt.Fprintf(b, "ask = %s\n", renderStringArray(c.Permissions.Ask))
		}
		b.WriteString("\n")
	}
}

// renderDeltaSandbox writes the [sandbox] section.
func renderDeltaSandbox(b *strings.Builder, c *Config, d *Config) {
	// [sandbox]
	if !reflect.DeepEqual(c.Sandbox, d.Sandbox) {
		var sandboxBuf strings.Builder
		if c.Sandbox.WorkspaceRoot != "" {
			fmt.Fprintf(&sandboxBuf, "workspace_root = %q\n", c.Sandbox.WorkspaceRoot)
		}
		if len(c.Sandbox.AllowWrite) > 0 {
			fmt.Fprintf(&sandboxBuf, "allow_write = %s\n", renderStringArray(c.Sandbox.AllowWrite))
		}
		// Only persist a bash mode when its effective value differs from the
		// platform default. On Windows, even explicit "enforce" currently
		// resolves to "off", so project configs should not imply otherwise.
		if strings.TrimSpace(c.Sandbox.Bash) != "" && c.BashMode() != d.BashModeForGOOS(runtimeGOOS) {
			fmt.Fprintf(&sandboxBuf, "bash = %q\n", c.BashMode())
		}
		if c.Sandbox.Network != d.Sandbox.Network {
			fmt.Fprintf(&sandboxBuf, "network = %v\n", c.Sandbox.Network)
		}
		if sandboxBuf.Len() > 0 {
			b.WriteString("[sandbox]\n")
			b.WriteString(sandboxBuf.String())
			b.WriteString("\n")
		}
	}
}

// renderDeltaPlugins writes the [[plugins]] entries a project file keeps.
func renderDeltaPlugins(b *strings.Builder, c *Config) {
	// [[plugins]] — always include when set; replaces all existing entries
	for _, pl := range tomlPluginsForScope(c.Plugins, RenderScopeProject) {
		b.WriteString("[[plugins]]\n")
		fmt.Fprintf(b, "name    = %q\n", pl.Name)
		if pl.Type != "" {
			fmt.Fprintf(b, "type    = %q\n", pl.Type)
		}
		if pl.Command != "" {
			fmt.Fprintf(b, "command = %q\n", pl.Command)
		}
		if len(pl.Args) > 0 {
			fmt.Fprintf(b, "args    = %s\n", renderStringArray(pl.Args))
		}
		if pl.URL != "" {
			fmt.Fprintf(b, "url     = %q\n", pl.URL)
		}
		if len(pl.Headers) > 0 {
			fmt.Fprintf(b, "headers = %s\n", renderStringMap(pl.Headers))
		}
		if len(pl.Env) > 0 {
			fmt.Fprintf(b, "env     = %s\n", renderStringMap(pl.Env))
		}
		if pl.StartupTimeoutSeconds > 0 {
			fmt.Fprintf(b, "startup_timeout_seconds = %d\n", pl.StartupTimeoutSeconds)
		}
		if pl.CallTimeoutSeconds > 0 {
			b.WriteString("# Per-server MCP call timeout; 0 keeps the global/default cap.\n")
			fmt.Fprintf(b, "call_timeout_seconds = %d\n", pl.CallTimeoutSeconds)
		}
		if hasPositiveIntMap(pl.ToolTimeoutSeconds) {
			b.WriteString("# Raw MCP tool names with per-tool call timeouts.\n")
			fmt.Fprintf(b, "tool_timeout_seconds = %s\n", renderIntMap(pl.ToolTimeoutSeconds))
		}
		renderPluginPolicy(b, pl)
		b.WriteString("\n")
	}
}
