// Inline placeholders for files saved in the workspace's paste store. The
// textarea holds the reference token (@//<name>/), the model resolves it to
// .reasonix/attachments/<name>, and the UI draws it as a compact file chip.
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp|svg|tiff?)$/i;

export const ATTACHMENT_DIR = ".reasonix/attachments";

export function isAttachmentRefName(name: string): boolean {
  return NAME_RE.test(name) && !name.includes("..");
}

export const attachmentRefToken = (name: string) => `@//${name}/`;
// U+2060 WORD JOINER after every filename hyphen. A plain token breaks after a
// hyphen when it reaches the end of a line, splitting the chip across two rows
// and indenting whatever follows; joined, the whole token wraps to the next
// line. It is invisible and stripped before the text is sent.
const LINE_JOINER = "\u2060";
export const attachmentRefSource = (name: string) => `@//${name.replace(/-/g, `-${LINE_JOINER}`)}/`;
export const stripAttachmentJoiners = (text: string) => text.split(LINE_JOINER).join("");
export const attachmentRefLabel = (name: string) => `.${name}`;
export const attachmentRefPath = (name: string) => `${ATTACHMENT_DIR}/${name}`;
export const attachmentNameFromPath = (path: string) => path.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? path;
export const isImageAttachmentName = (name: string) => IMAGE_RE.test(name);

export interface AttachmentRefPart {
  kind: "ref";
  name: string;
  token: string;
  at: number;
}

// Splits a message into prose and inline attachment placeholders. Anything that
// is not a complete, clean @//<name>/ token stays literal text. The scan is a
// plain walk rather than one regex so a placeholder keeps working when the user
// types right against it ("@//name/123"), when two placeholders touch
// ("@//a/@//b/"), and when prose sits against either side. Only a following
// slash ("@//name/extra") or a Latin word character directly before "@//"
// (mail@//name/) disqualifies a token.
export function splitAttachmentRefs(text: string): Array<string | AttachmentRefPart> {
  const out: Array<string | AttachmentRefPart> = [];
  let from = 0;
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf("@//", i);
    if (at < 0) break;
    const prev = at > 0 ? text[at - 1] ?? "" : "";
    if (/[A-Za-z0-9]/.test(prev)) { i = at + 3; continue; }
    const end = text.indexOf("/", at + 3);
    if (end < 0) break;
    const name = stripAttachmentJoiners(text.slice(at + 3, end));
    const after = text[end + 1] ?? "";
    if (!isAttachmentRefName(name) || after === "/") { i = at + 3; continue; }
    if (at > from) out.push(text.slice(from, at));
    out.push({ kind: "ref", name, token: attachmentRefToken(name), at });
    from = end + 1;
    i = from;
  }
  if (from < text.length) out.push(text.slice(from));
  return out.length > 0 ? out : [text];
}

/** Rewrites every placeholder token in a stored message to its joined source
 *  form, so an editor that adopts chips from text (a history message being
 *  rewritten) renders them with the same line-safe tokens as the composer. */
export function attachmentRefsToSource(text: string): string {
  return splitAttachmentRefs(text).map((part) => (typeof part === "string" ? part : attachmentRefSource(part.name))).join("");
}

export function attachmentRefNamesInText(text: string): string[] {
  const names: string[] = [];
  for (const part of splitAttachmentRefs(text)) {
    if (typeof part !== "string" && !names.includes(part.name)) names.push(part.name);
  }
  return names;
}
