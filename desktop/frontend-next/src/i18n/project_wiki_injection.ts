// The project's wiki was handed to the model: what it said about the project,
// in the reader's language.
//
// The payload is the kernel's own record of the injection, so the sentence
// names the same map the model was given rather than a summary of it.
export const PROJECT_WIKI_INJECTED = "project_wiki_injected";

interface Injection {
  project?: string;
  summary?: string;
  stack?: string;
}

// The two things a reader wants to know: which project, and what it is made
// of. The purpose stands in for a stack the wiki named none.
export function projectWikiInjectionVars(detail: string | undefined): Record<string, string> | undefined {
  if (!detail) return undefined;
  let p: Injection;
  try {
    p = JSON.parse(detail) as Injection;
  } catch {
    return undefined;
  }
  if (!p || typeof p.project !== "string" || !p.project) return undefined;
  const stack = p.stack || p.summary || p.project;
  return { project: p.project, stack };
}
