import { current, t } from "../i18n";
import type { HubPort, RuntimeView, TreeWorkspace } from "../port/hub";

// Generating a project wiki is a normal conversation, not a floating window:
// the person sees a new session, watches the model read the project, and can
// stay in that session to ask follow-ups. The host only opens the session and
// starts it with one prompt; the model does the reading and the writing with
// its own tools, the same way it would do any other task.

/** The hub calls a session-backed generation needs. */
export type WikiSessionHub = Pick<HubPort, "open" | "portFor">;

/** The one prompt that starts a wiki session. It tells the model to read the
 *  project with its own tools and write the two wiki files back, using an
 *  existing wiki as the shape to follow. Written for people in the interface
 *  language, like the wiki itself. */
export function wikiSessionPrompt(root: string): string {
  const name = root.split(/[\\/]/).filter(Boolean).at(-1) || root;
  const language = current() === "zh"
    ? "Write the wiki in Simplified Chinese (中文)."
    : "Write the wiki in English.";
  return [
    `Generate the project wiki for ${name}. This is the project you are working in.`,
    "Read the project with your tools: README, manifests, entrypoints and source layout.",
    "Do not guess; describe only what is actually here — what it does, its stack, where the code lives, and how it is run and tested.",
    "If .reasonix/wiki.json already exists, read it first and keep its structured facts (schema, project_root, generated_at, languages, dependencies, entrypoints, etc.); update only what the project now says.",
    "Write two files with your tools:",
    "1. .reasonix/wiki.md — a short, reader-friendly narrative of three to six sentences, plain prose, no headings or code fences.",
    "2. .reasonix/wiki.json — keep the existing JSON shape and put the same narrative in its \"summary\" field. Add a \"diagrams\" array with three entries (kind architecture/flow/sequence, each with a title and a mermaid string) drawn from what the project really has.",
    "Each mermaid value must be valid Mermaid source with \\n for line breaks, never wrapped in a code fence.",
    language,
    "When both files are written, reply with a one-line confirmation of what you wrote.",
  ].join(" ");
}

/** Open a fresh session on a project and start it with the wiki prompt. The
 *  returned pane is the conversation the model generates in, so the reader
 *  watches it and it stays in the session list afterwards. */
export async function generateWikiInSession(hub: WikiSessionHub, ws: TreeWorkspace): Promise<RuntimeView> {
  const pane = await hub.open({ root: ws.root });
  await hub.portFor(pane).submit(wikiSessionPrompt(ws.root));
  return pane;
}

/** Kept for callers that only need the local label. */
export const wikiSessionLabel = (root: string) => root.split(/[\\/]/).filter(Boolean).at(-1) || root;

// A title for the session is useful in follow-ups; resolved lazily so the
// i18n table is settled at call time.
export function wikiTaskTitle(): string {
  return t("session.generate_project_wiki");
}
