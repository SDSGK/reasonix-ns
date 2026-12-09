import { useSyncExternalStore } from "react";
import { t } from "../i18n";
import { reason } from "../i18n/kernel";
import type { HubPort, RuntimeView, TreeWorkspace, WorkspaceWiki } from "../port/hub";

// Generating a project's wiki is two steps: the scan answers at once, and the
// narrative a model writes lands beside it through the summary route. The run
// lives here rather than in the menu that starts it, because the menu closes
// the moment it is clicked and the window has to outlive it.
//
// A failed narrative leaves the scan exactly where it is: the facts were
// written before the model was asked, and nothing here ever clears them.

/** What the model is asked for: prose about the project, read from the project.
 *  It answers a question; the host owns every file. */
const SUMMARY_PROMPT = [
  "Read this project and write a short narrative that tells someone opening it for the first time what it is and how it is put together:",
  "what it does, the stack it uses, where the code lives, and how it is run and tested.",
  "Use the project's own README, manifests and entrypoints; do not guess.",
  "Answer with the narrative only: three to six sentences of plain prose, no headings, no bullet list, no code fences.",
].join(" ");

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
      answer = await port.askSide(held.id, SUMMARY_PROMPT, [], (progress) => {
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
    advance({ phase: "saving", text: answer });
    const saved = await hub.saveWorkspaceWikiSummary!(ws.root, answer.trim());
    advance({ phase: "done", facts: saved, text: saved.summary ?? answer.trim() });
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
