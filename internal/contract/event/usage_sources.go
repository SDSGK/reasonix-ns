package event

import (
	_ "embed"
	"encoding/json"
	"slices"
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

// UsageSources lists every source a request can be billed to, in the order
// the file carries them.
func UsageSources() []string {
	var doc usageSourcesDoc
	if err := json.Unmarshal(usageSourcesJSON, &doc); err != nil {
		return nil
	}
	return doc.Sources
}

// KnownUsageSource reports whether a source is one the kernel bills to.
func KnownUsageSource(source string) bool {
	return slices.Contains(usageSourceNames, source)
}
