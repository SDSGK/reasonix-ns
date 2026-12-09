package config

import (
	"strings"
	"time"
)

// SideSessionIdle is how long a side conversation may sit without a question
// before the kernel releases it and frees its slot; zero releases nothing on
// its own.
func (c *Config) SideSessionIdle() time.Duration {
	if c == nil {
		return 0
	}
	return time.Duration(max(c.Agent.SideSessionIdleSeconds, 0)) * time.Second
}

// SideSessionLimit is how many side conversations may be open at once; zero,
// the default, sets no limit. A negative value in the file reads as none.
func (c *Config) SideSessionLimit() int {
	if c == nil {
		return 0
	}
	return max(c.Agent.MaxSideSessions, 0)
}

// QueuedInputLimit is how many prompts may wait in a session's queue; zero, the
// default, sets no limit. A negative value in the file reads as none.
func (c *Config) QueuedInputLimit() int {
	if c == nil {
		return 0
	}
	return max(c.Agent.MaxQueuedInputs, 0)
}

// renderConcurrencyLimits writes the settings that bound how much runs at once.
func renderConcurrencyLimits(b *strings.Builder, c *Config, defaults *Config) {
	agentSetting(b, "max_subagent_depth", c.Agent.MaxSubagentDepth, defaults.Agent.MaxSubagentDepth, "nested subagent delegation depth; 1 restores the old single-layer boundary")
	agentSetting(b, "max_subagent_concurrency", c.Agent.MaxSubagentConcurrency, defaults.Agent.MaxSubagentConcurrency, "session-wide sub-agent concurrency (spawn_agents/skills)")
	agentSetting(b, "max_parallel_writers", c.Agent.MaxParallelWriters, defaults.Agent.MaxParallelWriters, "concurrent writers with non-overlapping write_paths")
	agentSetting(b, "max_side_sessions", c.Agent.MaxSideSessions, defaults.Agent.MaxSideSessions, "side conversations open at once; 0 = no limit; user file only")
	agentSetting(b, "side_session_idle_seconds", c.Agent.SideSessionIdleSeconds, defaults.Agent.SideSessionIdleSeconds, "seconds a side conversation may sit without a question before it is released; 0 = never released on its own; user file only")
	agentSetting(b, "max_provider_retries", c.Agent.MaxProviderRetries, defaults.Agent.MaxProviderRetries, "retries of a failed provider connection before the turn stops; 0 = keep trying until cancelled; user file only")
	agentSetting(b, "max_queued_inputs", c.Agent.MaxQueuedInputs, defaults.Agent.MaxQueuedInputs, "prompts waiting in a session's queue; 0 = no limit; user file only")
}
