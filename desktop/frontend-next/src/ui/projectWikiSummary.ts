import { useSyncExternalStore } from "react";
import { current, t } from "../i18n";
import { reason } from "../i18n/kernel";
import type { HubPort, RuntimeView, TreeWorkspace, WikiDiagram, WorkspaceWiki } from "../port/hub";

// Generating a project's wiki is two steps: the scan answers at once, and the
// narrative a model writes lands beside it through the summary route. The run
// lives here rather than in the menu that starts it, because the menu closes
// the moment it is clicked and the window has to outlive it.
//
// A failed narrative leaves the scan exactly where it is: the facts were
// written before the model was asked, and nothing here ever clears them.

/** What the model is asked for: prose about the project, read from the project.
 *  It answers a question; the host owns every file. */
const SUMMARY_PROMPT_BASE = [
  "Read this project and write a short narrative that tells someone opening it for the first time what it is and how it is put together:",
  "what it does, the stack it uses, where the code lives, and how it is run and tested.",
  "Use the project's own README, manifests and entrypoints; do not guess.",
  "Also draw three small Mermaid diagrams that help a newcomer: architecture, flow, and sequence.",
  "Answer with ONE strict JSON object and nothing else, shaped exactly as:",
  '{"summary":"three to six sentences of plain prose, no headings, no bullet list, no code fences",',
  '"diagrams":{"architecture":{"title":"...","mermaid":"flowchart TD\\n  A[Client] --> B[Server]"},',
  '"flow":{"title":"...","mermaid":"..."},"sequence":{"title":"...","mermaid":"..."}}}',
  "Each mermaid value is valid Mermaid source with \\n for line breaks, never wrapped in a code fence; draw only what the project really has.",
].join(" ");

/** The wiki is written for people to read, so its language follows the
 *  interface's. Read at call time, not on import: boot fixes the language after
 *  the module is loaded, and a test may drive either language in one process. */
export function summaryPrompt(): string {
  const instruction = current() === "zh"
    ? "Write the narrative in Simplified Chinese (中文), and write every diagram title in Chinese too, because the person reading it is using the Chinese interface."
    : "Write the narrative in English, and write every diagram title in English too, because the person reading it is using the English interface.";
  return `${SUMMARY_PROMPT_BASE} ${instruction}`;
}

/** What the model is asked to answer: prose plus the three diagrams. */
export interface WikiAnswer {
  summary: string;
  diagrams?: WikiDiagram[];
}

const DIAGRAM_KINDS = ["architecture", "flow", "sequence"] as const;

/** Models answer imperfectly: a code fence, a preamble, or plain prose with no
 *  JSON at all. A parse that cannot produce a narrative falls back to the whole
 *  answer, the way the wiki worked before diagrams existed. */
export function parseWikiAnswer(answer: string): WikiAnswer {
  const text = answer.trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const value = JSON.parse(text.slice(start, end + 1)) as {
        summary?: unknown;
        diagrams?: Record<string, { title?: unknown; mermaid?: unknown } | undefined>;
      };
      if (typeof value.summary === "string" && value.summary.trim()) {
        const diagrams: WikiDiagram[] = [];
        for (const kind of DIAGRAM_KINDS) {
          const d = value.diagrams?.[kind];
          const mermaid = typeof d?.mermaid === "string" ? d.mermaid.trim() : "";
          if (!mermaid) continue;
          diagrams.push({ kind, title: typeof d?.title === "string" ? d.title.trim() : "", mermaid });
        }
        return { summary: value.summary.trim(), ...(diagrams.length ? { diagrams } : {}) };
      }
    } catch {
      // Not JSON: the whole answer is the narrative.
    }
  }
  return { summary: text };
}

/** How long the model may take to write the narrative before the run is
 *  called a failure. Long enough for a reasoning model reading a whole
 *  project, short enough that a panel is never left waiting forever. */
const NARRATIVE_TIMEOUT_MS = 3 * 60_000;

export type WikiSummaryPhase = "scanning" | "writing" | "saving" | "done" | "failed";

export interface WikiSummaryRun {
  root: string;
  name: string;
  phase: WikiSummaryPhase;
  /** The facts the scan produced, from the moment they are there. */
  facts: WorkspaceWiki | null;
  /** What the model has written so far, so the window can show it being written. */
  text: string;
  /** What the model is doing right now, while it has not written a word yet.
   *  A model that thinks for a minute says nothing until its first token, and a
   *  panel that shows nothing during that minute looks stuck. */
  stage: string;
  error: string;
}

/** The hub calls a narrative needs. A window drawn against a hub that carries
 *  only part of them still generates the scan, and says why no narrative came. */
export type WikiSummaryHub = Partial<Pick<HubPort, "generateWorkspaceWiki" | "saveWorkspaceWikiSummary" | "runtimes" | "portFor">>;

let run: WikiSummaryRun | null = null;
// Which generation owns the window. A second one takes over, and the first
// stops reporting and stops writing: two narratives must not both reach a wiki.
let owner = 0;
const listeners = new Set<() => void>();

const publish = (next: WikiSummaryRun | null) => {
  run = next;
  for (const listener of listeners) listener();
};

export const subscribeWikiSummary = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const wikiSummaryRun = () => run;

export function useWikiSummary(): WikiSummaryRun | null {
  return useSyncExternalStore(subscribeWikiSummary, wikiSummaryRun);
}

/** Whether this hub can write a narrative at all. */
export const canWriteWikiSummary = (hub: WikiSummaryHub) =>
  Boolean(hub.generateWorkspaceWiki && hub.saveWorkspaceWikiSummary && hub.runtimes && hub.portFor);

/** The pane a narrative is written in: one of this machine's own, rooted at the
 *  project. A side conversation is read-only and works in its pane's folder, so
 *  a pane on another machine, or on another project, cannot answer for this one. */
function paneFor(runtimes: RuntimeView[], root: string): RuntimeView | undefined {
  const want = root.replace(/[/\\]+$/, "");
  return runtimes.find((rt) => !rt.host && rt.root.replace(/[/\\]+$/, "") === want);
}

/** Scans the project, then has a model write its narrative and puts it into the
 *  wiki. Every step reports into the run the window draws. */
export async function writeWikiSummary(hub: WikiSummaryHub, ws: TreeWorkspace): Promise<void> {
  const mine = ++owner;
  const advance = (next: Partial<WikiSummaryRun>) => {
    if (owner !== mine || !run) return;
    publish({ ...run, ...next });
  };
  publish({ root: ws.root, name: ws.name, phase: "scanning", facts: null, text: "", stage: "", error: "" });
  // A provider that never answers would leave the ask pending for as long as
  // the side conversation is held, and the panel would sit on "writing" with no
  // way out. The cap turns a hang into a failure the panel can show; the facts
  // the scan produced are already saved and stay.
  const ctrl = new AbortController();
  const cap = setTimeout(() => ctrl.abort(), NARRATIVE_TIMEOUT_MS);
  try {
    const facts = await hub.generateWorkspaceWiki!(ws.root);
    advance({ phase: "writing", facts });
    const pane = paneFor(await hub.runtimes!(), ws.root);
    if (!pane) {
      // No pane is open on this project, so there is no read-only conversation
      // working in it to ask. The scan stays; the window says what is missing.
      advance({ phase: "failed", error: t("session.wiki_summary_needs_a_pane") });
      return;
    }
    const port = hub.portFor!(pane);
    const held = await port.openSide();
    let answer: string;
    try {
      answer = await port.askSide(held.id, summaryPrompt(), [], (progress) => {
        // The kernel reports four kinds: text, thinking, tool and waiting.
        // Only text is the narrative; the others say what the model is doing
        // while it has not written a word yet, and a panel that showed nothing
        // during a long think looked stuck.
        if (progress.kind === "text") {
          if (!progress.text) return;
          advance({ text: (run?.text ?? "") + progress.text, stage: "" });
          return;
        }
        if (progress.kind === "tool") {
          advance({ stage: progress.tool ?? "" });
          return;
        }
        if (progress.kind === "thinking" || progress.kind === "waiting") {
          advance({ stage: "thinking" });
        }
      }, ctrl.signal);
    } finally {
      void port.closeSide(held.id).catch(() => {});
    }
    if (owner !== mine) return;
    if (!answer.trim()) {
      advance({ phase: "failed", error: t("session.wiki_summary_came_back_empty") });
      return;
    }
    const parsed = parseWikiAnswer(answer);
    advance({ phase: "saving", text: parsed.summary });
    // Only pass the third argument when diagrams were actually parsed: an
    // older hub (and its tests) still sees the two-argument call it knows.
    const saved = parsed.diagrams
      ? await hub.saveWorkspaceWikiSummary!(ws.root, parsed.summary, parsed.diagrams)
      : await hub.saveWorkspaceWikiSummary!(ws.root, parsed.summary);
    advance({ phase: "done", facts: saved, text: saved.summary ?? parsed.summary });
  } catch (e) {
    // An aborted ask is this run's own cap firing, not a provider fault, and
    // "The operation was aborted" is not a sentence a reader can act on.
    advance({ phase: "failed", error: ctrl.signal.aborted ? t("session.wiki_summary_timed_out") : reason(e) });
  } finally {
    clearTimeout(cap);
  }
}

/** Ends the run: the window closes and the record goes with it. */
export function clearWikiSummary(): void {
  owner++;
  publish(null);
}
