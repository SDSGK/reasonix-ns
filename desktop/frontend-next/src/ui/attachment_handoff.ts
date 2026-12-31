import type { Attachment } from "../port/attachment";
import { attachmentNameFromPath, attachmentRefNamesInText, attachmentRefPath, isAttachmentRefName, isImageAttachmentName, stripAttachmentJoiners } from "./attachment_refs";
import { chipId, releaseChip, type Chip } from "./composerChips";

// A pasted attachment has two handles once saved: the inline @//name/ chip in
// the text and the card above the box. These helpers keep the pairing rules
// out of the composer's render path: a card marks itself as paired (inBox) and
// carries the saved attachment name, and the two sides drop each other when
// one of them is removed.
export function uploadedName(a: Attachment): string {
  const name = attachmentNameFromPath(a.path);
  return isAttachmentRefName(name) ? name : "";
}

/** Marks the uploaded card ready, naming it by the saved attachment so both
 *  handles point at the same file under .reasonix/attachments. */
export function uploadedCard(c: Chip, id: string, a: Attachment): Chip {
  if (c.k !== "attachment" || c.id !== id) return c;
  const name = uploadedName(a);
  return name
    ? { ...c, a, name, state: "ready" as const, error: "", inBox: true }
    : { ...c, a, state: "ready" as const, error: "" };
}

/** Drops cards whose inline placeholder was edited out of the text. */
export function dropUnlinkedCards(shots: Chip[], inline: string[], release: (c: Chip) => void = releaseChip): Chip[] {
  const names = new Set(inline);
  let dropped = false;
  const next = shots.filter((c) => {
    if (c.k !== "attachment" || !c.inBox || names.has(c.name)) return true;
    dropped = true;
    release(c);
    return false;
  });
  return dropped ? next : shots;
}

/** Path references to prepend on send, skipping attachments that already ride
 *  in the text as an inline @//name/ chip so the model does not see them twice. */
export function attachmentRefsFor(text: string, shots: Chip[]): string[] {
  const inline = new Set(attachmentRefNamesInText(text));
  return shots.flatMap((c) =>
    c.k === "attachment" && c.a && !inline.has(attachmentNameFromPath(c.a.path)) ? [c.a.ref] : [],
  );
}

interface ImageURLPort { workspaceImageURL?: (path: string) => string }

/** A ready card for a file already stored under .reasonix/attachments (dragged
 *  from the paste manager), carrying the same shape an upload produces. */
export function attachmentCard(name: string, port?: ImageURLPort): Chip | null {
  if (!isAttachmentRefName(name)) return null;
  const path = attachmentRefPath(name);
  const card: Chip = { k: "attachment", id: chipId(), name, state: "ready", inBox: true, a: { path, ref: "@" + path, image: isImageAttachmentName(name) } };
  const url = isImageAttachmentName(name) ? port?.workspaceImageURL?.(path) : undefined;
  return url ? { ...card, url } : card;
}

function appendMissingCards(cards: Chip[], setShots: (update: (prev: Chip[]) => Chip[]) => void): void {
  if (cards.length === 0) return;
  setShots((prev) => {
    const have = new Set(prev.flatMap((c) => (c.k === "attachment" ? [c.name, c.a ? attachmentNameFromPath(c.a.path) : ""] : [])));
    const fresh = cards.filter((c) => c.k === "attachment" && !have.has(c.name));
    return fresh.length ? [...prev, ...fresh] : prev;
  });
}

/** A drop of paste-store files adds them as attachments: an inline @//name/
 *  chip per file plus one card above the box, reusing the saved file without
 *  copying it. Existing cards for the same file are kept, not duplicated. */
export function receiveAttachmentRefs(
  names: string[], chips: { attachRef: (name: string) => void },
  setShots: (update: (prev: Chip[]) => Chip[]) => void, port?: ImageURLPort,
): void {
  const cards: Chip[] = [];
  for (const name of names) {
    if (!isAttachmentRefName(name)) continue;
    chips.attachRef(name);
    const card = attachmentCard(name, port);
    if (card) cards.push(card);
  }
  appendMissingCards(cards, setShots);
}

/** Gives every restored attachment placeholder its card above the box again
 *  (undo after deleting everything, or a draft brought back). Cards already
 *  listed for that file are left alone. */
export function restoreAttachmentCards(
  names: string[], setShots: (update: (prev: Chip[]) => Chip[]) => void, port?: ImageURLPort,
): void {
  const cards = names.flatMap((name) => { const card = attachmentCard(name, port); return card ? [card] : []; });
  appendMissingCards(cards, setShots);
}

/** The text the model reads: the line-join hints inside attachment tokens are
 *  a composer layout detail and never travel with the message. */
export const sendableText = stripAttachmentJoiners;
