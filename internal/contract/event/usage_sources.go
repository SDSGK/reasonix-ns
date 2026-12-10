package event

import (
	_ "embed"
)

//go:embed usage_sources.json
var usageSourcesJSON []byte

// usageSourceNames is every source the kernel bills a request to, in one
// place. The file carries the same list for the window to read: a source the
// kernel bills and the window cannot name would be spent money with nothing
// to show for it.
var usageSourceNames = []string{
	UsageSourceExecutor,
	UsageSourcePlanner,
	UsageSourceSubagent,
	UsageSourceCompaction,
	UsageSourceClassifier,
	UsageSourceTitle,
	UsageSourceCapabilityRouter,
	UsageSourceRecoveryReviewer,
	UsageSourceGoalEvaluator,
	UsageSourcePromptRefine,
	UsageSourceCommitMessage,
	UsageSourceInjectionScreen,
	UsageSourceWikiNarrative,
	UsageSourceAdvisor,
	UsageSourceBestOf,
	UsageSourceBestOfJudge,
	UsageSourceDeepSeekSearch,
	UsageSourceDeepSeekFetch,
	UsageSourceSide,
}

// usageSourcesDoc is what the file carries.
type usageSourcesDoc struct {
	Sources []string `json:"sources"`
}
