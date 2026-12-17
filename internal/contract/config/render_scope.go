package config

import (
	"fmt"
	"strings"
)

// renderScopeHeader writes the resolution-order notes, the schema marker
// and the model, language and credential keys.
func renderScopeHeader(b *strings.Builder, c *Config, scope RenderScope) {
	b.WriteString("# Reasonix configuration.\n")
	fmt.Fprintf(b, "# Resolution order: flag > project config > %s > built-in defaults.\n", processRoots().userConfigDisplayPath())
	b.WriteString("# Project config: ./reasonix.toml, otherwise .reasonix/reasonix.toml.\n")
	b.WriteString("# Fields marked user/global only are not overridden by project config.\n")
	b.WriteString("# Secrets are named via api_key_env and stored in Reasonix's global .env; never put keys here.\n\n")

	fmt.Fprintf(b, "config_version = %d   # schema marker for diagnostics; old versions may ignore it\n", configVersion(c))
	fmt.Fprintf(b, "default_model = %q\n", c.DefaultModel)
	if c.Language != "" {
		fmt.Fprintf(b, "language      = %q   # ui/model language; empty = auto-detect from $LANG / $REASONIX_LANG\n", c.Language)
	} else {
		b.WriteString("# language      = \"zh\"   # ui/model language; empty = auto-detect from $LANG / $REASONIX_LANG\n")
	}
	if scope != RenderScopeProject {
		if c.AutoSubmit {
			b.WriteString("auto_submit = true   # CLI ask: commit a multi-question batch once its last question is answered; user/global only\n")
		}
		fmt.Fprintf(b, "credentials_store = %q   # legacy compatibility; provider keys are saved in Reasonix's global .env\n%s", normalizeCredentialsStore(c.CredentialsStore), emptyProvidersLine(c.Providers))
	}
	b.WriteString("\n")
}

// renderScopeUI writes the [ui] section.
func renderScopeUI(b *strings.Builder, c *Config, scope RenderScope, defaults *Config) {
	if shouldRenderUI(c, defaults, scope) {
		renderUISection(b, c, scope)
	}
}

// renderScopeDesktop writes the CLI and desktop sections, and the
// project-only provider_access line.
func renderScopeDesktop(b *strings.Builder, c *Config, scope RenderScope) {
	if scope != RenderScopeProject {
		renderCLIConfig(b, c, scope)
		renderDesktopSection(b, c)
	} else if c.Desktop.ProviderAccess != nil {
		// provider_access is intentionally mergeable across user and project configs. It is the only desktop
		// field written to reasonix.toml: local providers then appear in that workspace's desktop model
		// switcher without copying user-global appearance or security preferences into the project.
		b.WriteString("[desktop]\n")
		fmt.Fprintf(b, "provider_access = %s   # providers available to this workspace in the desktop model switcher\n\n", renderStringArray(c.Desktop.ProviderAccess))
	}
}

// renderScopeUserSections writes the sections only a user or full scope carries.
func renderScopeUserSections(b *strings.Builder, c *Config, scope RenderScope) {
	if scope != RenderScopeProject {
		if c.CLITelemetryConfigured() {
			b.WriteString("[telemetry]\n")
			fmt.Fprintf(b, "cli_metrics = %q   # CLI content-free usage metrics: auto|on|off; auto requires a local interactive terminal\n\n", c.CLITelemetryMode())
		}

		renderProgressWatchSection(b, c)
		renderAutoArchiveSection(b, c)
		renderServeAndPeers(b, c)
		renderObservabilitySection(b, c)
		renderNotificationsSection(b, c)
	}
}

// renderScopeNetwork writes the [network] section.
func renderScopeNetwork(b *strings.Builder, c *Config, scope RenderScope, defaults *Config) {
	if shouldRenderNetwork(c, defaults, scope) {
		b.WriteString("[network]\n")
		fmt.Fprintf(b, "proxy_mode = %q   # auto|env|custom|off; auto currently uses env proxy\n", c.NetworkProxyMode())
		if c.Network.ProxyURL != "" {
			fmt.Fprintf(b, "proxy_url  = %q   # custom override, e.g. socks5://127.0.0.1:7890\n", c.Network.ProxyURL)
		} else {
			b.WriteString("# proxy_url  = \"socks5://127.0.0.1:7890\"   # optional custom override\n")
		}
		if c.Network.NoProxy != "" {
			fmt.Fprintf(b, "no_proxy   = %q   # honored for proxy_mode = \"custom\"\n", c.Network.NoProxy)
		} else {
			b.WriteString("# no_proxy   = \"localhost,127.0.0.1,.local\"   # honored for proxy_mode = \"custom\"\n")
		}
		renderNetworkResolvers(b, c, scope)
		proxyType := c.Network.Proxy.Type
		if proxyType == "" {
			proxyType = "socks5"
		}
		fmt.Fprintf(b, "type = %q   # http|https|socks5|socks5h\n", proxyType)
		if c.Network.Proxy.Server != "" {
			fmt.Fprintf(b, "server = %q\n", c.Network.Proxy.Server)
		} else {
			b.WriteString("# server = \"127.0.0.1\"\n")
		}
		if c.Network.Proxy.Port > 0 {
			fmt.Fprintf(b, "port = %d\n", c.Network.Proxy.Port)
		} else {
			b.WriteString("# port = 7890\n")
		}
		if c.Network.Proxy.Username != "" {
			fmt.Fprintf(b, "username = %q\n", c.Network.Proxy.Username)
		} else {
			b.WriteString("# username = \"\"\n")
		}
		if c.Network.Proxy.Password != "" {
			fmt.Fprintf(b, "password = %q   # supports ${VAR} expansion\n", c.Network.Proxy.Password)
		} else {
			b.WriteString("# password = \"${REASONIX_PROXY_PASSWORD}\"   # optional; supports ${VAR} expansion\n")
		}
		b.WriteString("\n")
	}
}

// renderScopeEnvironment writes the [environment] section.
func renderScopeEnvironment(b *strings.Builder, c *Config, scope RenderScope, defaults *Config) {
	if shouldRenderEnvironment(c, defaults, scope) {
		renderEnvironmentConfig(b, c.Environment)
	}
}

// renderScopeAgent writes the [agent] section.
func renderScopeAgent(b *strings.Builder, c *Config, scope RenderScope, defaults *Config) {
	b.WriteString("[agent]\n")
	if shouldRenderSystemPrompt(c, defaults, scope) {
		b.WriteString("system_prompt = " + tomlMultilineBasicString(c.Agent.SystemPrompt) + "\n")
	} else {
		b.WriteString("# system_prompt = \"\"\"...\"\"\"   # omit to use the built-in prompt for this version\n")
	}
	if c.Agent.SystemPromptFile != "" {
		fmt.Fprintf(b, "system_prompt_file = %q\n", c.Agent.SystemPromptFile)
	} else {
		b.WriteString("# system_prompt_file = \"prompts/system.md\"   # project paths stay in <workspace>; user paths may fall back to <reasonix home>\n")
	}
	fmt.Fprintf(b, "temperature       = %s\n", formatFloat(c.Agent.Temperature))
	if strings.TrimSpace(c.Agent.RecoveryModel) != "" {
		fmt.Fprintf(b, "recovery_model = %q   # optional independent reviewer for low-risk automatic recovery\n", c.Agent.RecoveryModel)
	} else {
		b.WriteString("# recovery_model = \"deepseek-pro\"   # optional; falls back to guardian then main model\n")
	}
	if lang := c.ReasoningLanguage(); lang != "auto" {
		fmt.Fprintf(b, "reasoning_language = %q   # visible reasoning language: auto|zh|en\n", lang)
	} else {
		b.WriteString("# reasoning_language = \"zh\"   # visible reasoning language: auto|zh|en\n")
	}
	if c.TurnNarration() != TurnNarrationBrief {
		fmt.Fprintf(b, "turn_narration = %q   # between tool calls: brief|detailed (detailed asks for a few lines per batch)\n", c.TurnNarration())
	} else {
		b.WriteString("# turn_narration = \"detailed\"   # between tool calls: brief|detailed (detailed asks for a few lines per batch)\n")
	}
	fmt.Fprintf(b, "compact_ratio       = %s   # fold at this share of the model window (default 0.90)\n", formatFloat(c.Agent.CompactRatio))
	if c.Agent.CheckpointCeilingRatio > 0 {
		fmt.Fprintf(b, "checkpoint_ceiling_ratio = %s   # how small a fold's result must be to be accepted\n", formatFloat(c.Agent.CheckpointCeilingRatio))
	} else {
		b.WriteString("# checkpoint_ceiling_ratio = 0.50   # how small a fold's result must be to be accepted\n")
	}
	renderGrowthCompactRatio(b, c.Agent.GrowthCompactRatio)
	if len(c.Agent.PlanModeReadOnlyCommands) > 0 {
		fmt.Fprintf(b, "plan_mode_read_only_commands = %s   # legacy compatibility only; Plan bash uses Permissions\n", renderStringArray(c.Agent.PlanModeReadOnlyCommands))
	} else {
		b.WriteString("# plan_mode_read_only_commands = [\"gh issue view\"]   # legacy compatibility only; Plan bash uses Permissions\n")
	}
	renderEmbeddedDiffDetection(b, c)
	renderUnattended(b, c)
	renderAgentDelegation(b, c)
	if c.Agent.SubagentEffort != "" {
		fmt.Fprintf(b, "subagent_effort = %q   # default effort for subagent entry points\n", c.Agent.SubagentEffort)
	} else {
		b.WriteString("# subagent_effort = \"high\"   # optional default effort for subagents\n")
	}
	if len(c.Agent.SubagentEfforts) > 0 {
		fmt.Fprintf(b, "subagent_efforts = %s   # per-tool/skill effort overrides\n", renderStringMap(c.Agent.SubagentEfforts))
	} else {
		b.WriteString("# subagent_efforts = { review = \"max\", task = \"high\" }   # per-tool/skill effort overrides\n")
	}
	renderConcurrencyLimits(b, c, defaults)
	agentSetting(b, "subagent_claims", c.Agent.SubagentClaims, defaults.Agent.SubagentClaims, "optimistic (default): a sub-agent that declared no write_paths holds only the path it is writing; strict: it holds the whole workspace; user file only")
	agentSetting(b, "write_lease", c.Agent.WriteLease, defaults.Agent.WriteLease, "optimistic (default): a writer that declared no path does not hold the whole workspace against other sessions; strict: it does; user file only")
	agentSetting(b, "write_lease_max_wait_minutes", c.Agent.WriteLeaseMaxWaitMinutes, defaults.Agent.WriteLeaseMaxWaitMinutes, "minutes a write waits behind another session's claim before it fails with workspace.claim_timeout; 0 = wait as long as the turn lasts (default), 120 is a sensible limit; user file only")
	agentSetting(b, "plan_approval", c.Agent.PlanApproval, defaults.Agent.PlanApproval, "auto: the plan card answers itself and execution starts; user file only")
	agentSetting(b, "default_mode", c.Agent.DefaultMode, defaults.Agent.DefaultMode, "plan: a new conversation starts in plan mode (the mode picker still switches it); a resumed one keeps its own; user file only")
	agentBool(b, "mode_explicit", c.Agent.ModeExplicit, "true: the person chose plan/agent by hand, so a finished plan does not override that choice; user file only")
	if c.Agent.OutputStyle != "" {
		fmt.Fprintf(b, "output_style = %q   # persona/tone folded into the prompt\n", c.Agent.OutputStyle)
	} else {
		b.WriteString("# output_style = \"explanatory\"   # explanatory | learning | concise | custom; empty = default\n")
	}
	// Persona is the user's own identity, so it never goes into a project file.
	if p := c.Agent.Persona.Normalize(); scope != RenderScopeProject && !p.IsZero() {
		renderPersonaTable(b, p)
	}
	b.WriteString("\n")
}

// renderScopeProviders writes the [[providers]] entries a scope keeps.
func renderScopeProviders(b *strings.Builder, c *Config, scope RenderScope, defaults *Config) {
	if shouldRenderProviders(c, defaults, scope) {
		for _, p := range c.Providers {
			b.WriteString("[[providers]]\n")
			renderProviderEntryAnnotated(b, p)
			b.WriteString("\n")
		}
	}
}

// renderScopeTools writes the [tools] section and the sections nested in it.
func renderScopeTools(b *strings.Builder, c *Config, scope RenderScope) {
	b.WriteString("[tools]\n")
	renderToolLists(b, c, true)
	fmt.Fprintf(b, "bash_timeout_seconds = %d   # foreground safety cap; set 0 for no tool-local cap\n", c.BashTimeoutSeconds())
	fmt.Fprintf(b, "mcp_startup_timeout_seconds = %d   # background initialize + tools/list safety cap; per-plugin overrides may raise it\n", c.MCPStartupTimeoutSeconds())
	fmt.Fprintf(b, "mcp_call_timeout_seconds = %d   # default MCP call safety cap; per-plugin/tool overrides may raise it\n", c.MCPCallTimeoutSeconds())
	fmt.Fprintf(b, "protect_changed_files = %v   # refuse a whole-file write over a change made since the agent last saw the file\n", c.Tools.ChangedFilesProtected())
	fmt.Fprintf(b, "browser_tools = %v   # built-in browser tools; the browser starts on first use\n%s\n", c.Tools.BrowserToolsEnabled(), mcpResourcesLine(c.Tools))
	renderMCPLoadSection(b, c.Tools.MCPLoad)

	b.WriteString("[tools.background_jobs]\n")
	fmt.Fprintf(b, "stalled_warning_seconds = %d   # warn once per background job after this many quiet seconds; 0 disables\n\n", c.BackgroundJobStalledWarningSeconds())

	renderToolsShell(b, c.Tools.Shell, scope)

	renderLSPConfig(b, c.LSP)

	renderBrowserConfig(b, c.Browser)

	renderSkillsConfig(b, c)

	renderMemoryConfig(b, c.Memory)

	renderWikiConfig(b, c, scope)
}

// renderScopePermissions writes the [permissions] section.
func renderScopePermissions(b *strings.Builder, c *Config) {
	b.WriteString("[permissions]\n")
	b.WriteString("# Per-call gating. mode = writer fallback when no rule matches: ask|allow|deny.\n")
	b.WriteString("# Readers always default to allow. Precedence: deny > ask > allow > fallback.\n")
	b.WriteString("# Rules are \"Tool\" or \"Tool(specifier)\"; e.g. Bash(go test:*), Edit(src/**).\n")
	mode := c.Permissions.Mode
	if mode == "" {
		mode = "ask"
	}
	fmt.Fprintf(b, "mode  = %q\n", mode)
	renderPermissionFlags(b, c, true)
	b.WriteString(renderRuleList("deny", c.Permissions.Deny, `["Bash(rm -rf*)", "Bash(git push*)"]   # hard-blocked in every mode`))
	b.WriteString(renderRuleList("allow", c.Permissions.Allow, `["Bash(go test:*)", "Bash(git status:*)"]   # never prompted`))
	b.WriteString(renderRuleList("ask", c.Permissions.Ask, `["Edit(src/**)"]   # force a prompt even if otherwise allowed`))
	b.WriteString("\n")
}

// renderScopeSandbox writes the [sandbox] section.
func renderScopeSandbox(b *strings.Builder, c *Config) {
	b.WriteString("[sandbox]\n")
	b.WriteString("# Confine tool blast radius. File-writers (write_file/edit_file/multi_edit/move_file)\n")
	b.WriteString("# may only write under workspace_root (empty = current dir) and allow_write extras.\n")
	b.WriteString("# bash = \"enforce\" jails each command in an OS sandbox when available;\n")
	b.WriteString("# without one, bash execution is refused. Empty defaults to enforce on macOS/Linux.\n")
	b.WriteString("# Windows has no OS-level Bash sandbox and fixes bash = \"off\".\n")
	b.WriteString("# network allows sandboxed bash egress.\n")
	if c.Sandbox.WorkspaceRoot != "" {
		fmt.Fprintf(b, "workspace_root = %q\n", c.Sandbox.WorkspaceRoot)
	} else {
		b.WriteString("# workspace_root = \"\"            # default: current working directory\n")
	}
	if len(c.Sandbox.AllowWrite) > 0 {
		fmt.Fprintf(b, "allow_write = %s\n", renderStringArray(c.Sandbox.AllowWrite))
	} else {
		b.WriteString("# allow_write = [\"/tmp\"]          # extra dirs writers may also modify\n")
	}
	if len(c.Sandbox.ForbidRead) > 0 {
		fmt.Fprintf(b, "forbid_read = %s\n", renderStringArray(c.Sandbox.ForbidRead))
	} else {
		b.WriteString("# forbid_read = []                  # dirs the agent cannot read or list\n")
	}
	renderBashAndNetwork(b, c)
	fmt.Fprintf(b, "host_authorities = %s   # host services bash may call; user-global\n", renderStringArray(c.Sandbox.HostAuthorities))
	renderAllowDevices(b, c.Sandbox.AllowDevices)
	if len(c.Sandbox.AllowedDomains) > 0 {
		fmt.Fprintf(b, "allowed_domains = %s\n", renderStringArray(c.Sandbox.AllowedDomains))
	} else {
		b.WriteString("# allowed_domains = [\"github.com\", \"*.npmjs.org\"]   # limit bash egress to these hosts (macOS, Linux)\n")
	}
	renderDomainLists(b, c.Sandbox)
	b.WriteString("\n")
}

// renderScopeStatusline writes the [statusline] section.
func renderScopeStatusline(b *strings.Builder, c *Config, scope RenderScope) {
	if scope != RenderScopeProject {
		b.WriteString("[statusline]   # user/global only, ./reasonix.toml cannot set it\n")
		b.WriteString("# A custom status line: a command whose first stdout line replaces the built-in\n")
		b.WriteString("# data row. It receives {\"model\",\"contextUsed\",\"contextWindow\",\"cwd\"} as JSON on stdin.\n")
		if c.Statusline.Command != "" {
			fmt.Fprintf(b, "command = %q\n", c.Statusline.Command)
		} else {
			b.WriteString("# command = \"my-statusline.sh\"\n")
		}
		b.WriteString("\n")
	}
}

// renderScopeStorage writes the bot passthrough table, the storage roots and
// the attachment limits.
func renderScopeStorage(b *strings.Builder, c *Config, scope RenderScope) {
	renderPassthroughTable(b, "bot", c.Bot)

	renderStorage(b, c, scope)
	renderAttachments(b, c, scope)
}

// renderScopeSecrets writes the [secrets] section and the remote hosts.
func renderScopeSecrets(b *strings.Builder, c *Config, scope RenderScope) {
	// [secrets] is user/global only: LoadForRoot discards project values, so the
	// project scope never renders it. Rendering it here keeps saved toggles across rewrites.
	if scope != RenderScopeProject {
		b.WriteString("[secrets]   # credential protection; user/global only, ./reasonix.toml cannot override\n")
		if c.Secrets.FilterSubprocessEnv {
			b.WriteString("filter_subprocess_env = true   # strip credential-named env vars from tool/hook/LSP/MCP subprocesses\n")
		} else {
			b.WriteString("# filter_subprocess_env = false   # opt-in; stripping tokens breaks gh, HTTPS git push, npm publish\n")
		}
		if c.Secrets.ProtectSensitiveFiles {
			b.WriteString("protect_sensitive_files = true   # hide .env/.git-credentials/key files/~/.ssh from read tools\n")
		} else {
			b.WriteString("# protect_sensitive_files = false   # opt-in; hiding credential files can break legitimate edit workflows\n")
		}
		if !c.Secrets.ProtectCredentialFiles {
			b.WriteString("protect_credential_files = false   # opt-out; lets bash read raw SSH private keys and cloud credential files\n")
		}
		b.WriteString("\n")

		// [remote] is user/global only like [secrets]: LoadForRoot discards project
		// values so a cloned repo can never inject SSH hosts. Rendered so saved hosts
		// survive full-file config rewrites.
		renderRemoteSection(b, c.Remote)
	}
}

// renderScopePlugins writes the [[plugins]] entries a scope keeps.
func renderScopePlugins(b *strings.Builder, c *Config, scope RenderScope) {
	b.WriteString("# External MCP servers. type: \"stdio\" (default, a subprocess) | \"http\" | \"sse\".\n")
	b.WriteString("# ${VAR} / ${VAR:-default} are expanded from the environment in command/args/env/url/headers.\n")
	plugins := tomlPluginsForScope(c.Plugins, scope)
	if len(plugins) == 0 {
		b.WriteString("# [[plugins]]\n")
		b.WriteString("# name    = \"example\"\n")
		b.WriteString("# command = \"reasonix-plugin-example\"\n")
		b.WriteString("# startup_timeout_seconds = 60    # optional initialize + tools/list cap\n")
		b.WriteString("# call_timeout_seconds = 600       # optional per-server MCP call timeout\n")
		b.WriteString("# tool_timeout_seconds = { \"generate_video\" = 1800 }   # raw MCP tool names\n")
		b.WriteString("# [[plugins]]                                  # a remote server over Streamable HTTP\n")
		b.WriteString("# name    = \"stripe\"\n")
		b.WriteString("# type    = \"http\"\n")
		b.WriteString("# url     = \"https://mcp.stripe.com\"\n")
		b.WriteString("# headers = { Authorization = \"Bearer ${STRIPE_KEY}\" }\n")
	} else {
		for _, pl := range plugins {
			b.WriteString("\n[[plugins]]\n")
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
			renderPluginOverrides(b, pl)
			renderPluginPolicy(b, pl)
		}
	}
}
