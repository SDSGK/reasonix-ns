import { t } from "./index";

// Where a request's cost is charged. The kernel owns the list of sources —
// it is the one that bills to them — and this file only says what each one
// is called here. A source the kernel adds shows up under its own id until
// this build has words for it, rather than going missing.
//
// The list the kernel bills to lives in internal/contract/event/usage_sources.json;
// a test reads that file and holds this one to it.

// SOURCE_COPY is the wording of each source. The keys are the kernel's.
export const SOURCE_COPY: Record<string, string> = {
  executor: "usage.main_loop",
  planner: "session.planning",
  subagent: "common.subagents",
  compaction: "session.compaction",
  classifier: "chat.classifying",
  title: "memory.titling",
  "capability-router": "usage.source_capability_router",
  "recovery-reviewer": "usage.source_recovery_reviewer",
  "goal-evaluator": "session.goal_evaluation",
  "prompt-refine": "usage.source_prompt_refine",
  "commit-message": "usage.source_commit_message",
  "injection-screen": "usage.source_injection_screen",
  "wiki-narrative": "usage.source_wiki_narrative",
  advisor: "usage.source_advisor",
  "best-of": "usage.source_best_of",
  "best-of-judge": "usage.source_best_of_judge",
  "deepseek-search": "usage.source_deepseek_search",
  "deepseek-fetch": "usage.source_deepseek_fetch",
  side: "usage.source_side",
};

/** What one usage source is called. A source this build has no words for is
 *  named after itself, so the money it spent is still accounted for. */
export function usageSourceName(id: string): string {
  const key = SOURCE_COPY[id];
  return key ? t(key) : id;
}
